import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

interface Binding { readonly type: string; readonly name: string; readonly text?: string; readonly bucket_name?: string; readonly class_name?: string }
interface Metadata { readonly main_module: string; readonly bindings: readonly Binding[]; readonly assets?: { readonly config?: { readonly _headers?: string } }; readonly keep_bindings?: readonly string[]; readonly compatibility_date: string; readonly compatibility_flags: readonly string[] }
interface Script { bindings: readonly Binding[]; metadata: Metadata; readonly folder: string; process: ChildProcess | null; readonly port: number }
type Manifest = Readonly<Record<string, { readonly hash: string; readonly size: number }>>;

const WRANGLER = join(import.meta.dirname, '../../node_modules/wrangler/wrangler-dist/cli.js');
const free = async (): Promise<number> => {
  const server = createServer();
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => { server.close(resolve); });
  return port;
};
const NOT_FOUND = { status: 404, error: { code: 10_007, message: 'This Worker does not exist on your account.' } };
type Result = { readonly status: number; readonly error: { readonly code: number; readonly message: string } } | { readonly result: unknown; readonly status?: number };

/** The part of the API of Cloudflare that the CLI and Wrangler use. What is uploaded really runs, in the local runtime. */
export class FakeCloudflare {
  readonly requests: string[] = [];
  /** By account. */
  readonly ownNames = new Map<string, string>();
  readonly scripts = new Map<string, Script>();
  readonly buckets = new Set<string>();
  readonly accounts = [{ id: 'a'.repeat(32), name: 'Acme' }];
  /** The next upload is lost. */
  isFailing = false;
  address = '';
  #folder = '';
  #http!: Server;
  readonly #assets = new Map<string, Buffer>();
  readonly #manifests = new Map<string, Manifest>();
  readonly #ports = new Map<string, number>();
  readonly #waiting = new Map<string, FormData>();

  async start(host = '127.0.0.1'): Promise<this> {
    this.#folder = await mkdtemp(join(tmpdir(), 'fake-cloudflare-'));
    this.#http = createServer(async (incoming, outgoing) => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of incoming) chunks.push(chunk as Uint8Array);
      const { pathname, searchParams } = new URL(incoming.url!, 'http://localhost');
      const path = pathname.replace(/^\/client\/v4/, '');
      const request = new Request(`http://localhost${incoming.url}`, { method: incoming.method!, headers: incoming.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
      const answer = await this.#answer(incoming.method!, path, request, searchParams).catch((error: Error) => ({ status: 500, error: { code: 1, message: error.stack ?? error.message } }));
      this.requests.push(`${incoming.method} ${path} ${answer.status ?? 200}`);
      const body = 'error' in answer ? { success: false, errors: [answer.error], messages: [], result: null } : { success: true, errors: [], messages: [], result: answer.result, result_info: { total_pages: 1 } };
      outgoing.writeHead(answer.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => { this.#http.listen(0, host, resolve); });
    this.address = `http://127.0.0.1:${(this.#http.address() as AddressInfo).port}/client/v4`;
    return this;
  }
  async stop(): Promise<void> {
    await Promise.all([...this.scripts.values()].map((script) => this.#halt(script)));
    this.#http.closeAllConnections();
    this.#http.close();
    await rm(this.#folder, { recursive: true, force: true, maxRetries: 3 });
  }

  /** Where a server will be: it can be asked before it is there. */
  async portOf(account: string, name: string): Promise<number> {
    const key = `${account}/${name}`;
    const port = this.#ports.get(key) ?? await free();
    this.#ports.set(key, port);
    return port;
  }

  async #answer(method: string, path: string, request: Request, query: URLSearchParams): Promise<Result> {
    if (!/^Bearer \S+$/.test(request.headers.get('authorization') ?? '')) return { status: 401, error: { code: 10_000, message: 'Authentication error' } };
    if (path === '/accounts') return { result: this.accounts };
    const [, account = '', rest = ''] = /^\/accounts\/([0-9a-f]{32})\/(.*)$/.exec(path) ?? [];
    if (!account) return { status: 404, error: { code: 7_003, message: 'Could not route' } };
    if (rest === 'workers/subdomain') return this.#ownName(method, account, request);
    if (rest === 'workers/assets/upload') return this.#upload(request, query);
    if (rest === 'r2/buckets') { this.buckets.add((await request.json() as { name: string }).name); return { result: {} }; }
    if (rest.startsWith('r2/buckets/')) return this.buckets.has(rest.split('/')[2]!) ? { result: { name: rest.split('/')[2] } } : { status: 404, error: { code: 10_006, message: 'The specified bucket does not exist.' } };
    const [, kind = '', name = '', more = ''] = /^workers\/(scripts|services|workers)\/([\w-]+)\/?(.*)$/.exec(rest) ?? [];
    const key = `${account}/${name}`;
    const script = this.scripts.get(key);
    if (more === 'assets-upload-session') return this.#session(key, await request.json() as { manifest: Manifest });
    if (method === 'PUT' && !more) return this.#deploy(key, await this.portOf(account, name), await request.formData());
    if (kind && !script) return NOT_FOUND;
    if (kind === 'workers') return { result: { id: 'x', name, subdomain: { enabled: true, previews_enabled: false } } };
    if (kind === 'services') return { result: { id: name, default_environment: { environment: 'production', script: { last_deployed_from: 'wrangler' } } } };
    if (more === 'settings' && method === 'GET') return { result: { bindings: script!.bindings.map(({ text, ...binding }) => (binding.type === 'secret_text' ? binding : { ...binding, text })) } };
    if (more === 'deployments' && method === 'GET') return { result: { deployments: [{ id: 'now', source: 'wrangler', versions: [{ version_id: 'now', percentage: 100 }] }] } };
    // After the first time, what is uploaded waits until it is chosen.
    if (more === 'versions') { this.#waiting.set(key, await request.formData()); return { result: { id: 'next', resources: { script: { etag: 'x' } }, startup_time_ms: 1 } }; }
    if (more === 'deployments') return this.#deploy(key, script!.port, this.#waiting.get(key)!);
    if (more === 'script-settings') return { result: {} };
    if (more === 'subdomain') return { result: { enabled: true, previews_enabled: false } };
    if (more.startsWith('secrets')) return this.#secret(method, script!, more, request);
    if (method === 'DELETE' && !more) { await this.#halt(script!); await rm(script!.folder, { recursive: true, force: true }); this.scripts.delete(key); return { result: null }; }
    return { status: 404, error: { code: 7_003, message: `Nobody has written this: ${method} ${path}` } };
  }

  async #ownName(method: string, account: string, request: Request): Promise<Result> {
    if (method === 'PUT') {
      const { subdomain } = await request.json() as { subdomain: string };
      if (subdomain === 'taken') return { status: 409, error: { code: 10_031, message: 'Subdomain is unavailable' } };
      this.ownNames.set(account, subdomain);
    }
    const subdomain = this.ownNames.get(account);
    return subdomain ? { result: { subdomain } } : NOT_FOUND;
  }

  #session(key: string, { manifest }: { readonly manifest: Manifest }): Result {
    this.#manifests.set(key, manifest);
    const missing = Object.values(manifest).map(({ hash }) => hash).filter((hash) => !this.#assets.has(hash));
    const token = `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1_000) + 3_600 })).toString('base64url')}.x`;
    return { result: { jwt: token, buckets: missing.length ? [missing] : [] } };
  }
  async #upload(request: Request, query: URLSearchParams): Promise<Result> {
    for (const [hash, part] of await request.formData()) {
      const text = typeof part === 'string' ? part : await part.text();
      this.#assets.set(hash, Buffer.from(text, query.get('base64') === 'true' ? 'base64' : 'utf8'));
    }
    return { status: 201, result: { jwt: `e30.${Buffer.from('{"exp":9999999999}').toString('base64url')}.x` } };
  }

  async #deploy(key: string, port: number, form: FormData): Promise<Result> {
    if (this.isFailing) { this.isFailing = false; return { status: 400, error: { code: 10_021, message: 'An unknown error has occurred' } }; }
    const metadata = JSON.parse(form.get('metadata') as string) as Metadata;
    const before = this.scripts.get(key);
    const folder = before?.folder ?? join(this.#folder, key.replace('/', '-'));
    if (before) await this.#halt(before);
    await rm(join(folder, 'server'), { recursive: true, force: true });
    for (const [name, part] of form) if (typeof part !== 'string') await this.#write(join(folder, 'server', name), Buffer.from(await part.arrayBuffer()));
    for (const [name, { hash }] of Object.entries(this.#manifests.get(key) ?? {})) await this.#write(join(folder, 'assets', name), this.#assets.get(hash)!);
    if (metadata.assets?.config?._headers) await this.#write(join(folder, 'assets/_headers'), Buffer.from(metadata.assets.config._headers));
    const kept = (before?.bindings ?? []).filter(({ type, name }) => metadata.keep_bindings?.includes(type) && !metadata.bindings.some((binding) => binding.name === name));
    const script: Script = { folder, port, metadata, process: null, bindings: [...metadata.bindings, ...kept] };
    this.scripts.set(key, script);
    await this.#run(script);
    return { result: { id: key, etag: 'x', deployment_id: 'x', startup_time_ms: 1 } };
  }
  async #write(path: string, content: Buffer): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }

  async #secret(method: string, script: Script, more: string, request: Request): Promise<Result> {
    if (method === 'GET') return { result: script.bindings.filter(({ type }) => type === 'secret_text').map(({ type, name }) => ({ type, name })) };
    const given = method === 'DELETE' ? null : await request.json() as Binding;
    const name = given?.name ?? more.split('/')[1]!;
    script.bindings = [...script.bindings.filter((binding) => binding.name !== name), ...(given ? [{ type: 'secret_text', name, text: given.text! }] : [])];
    await this.#halt(script);
    await this.#run(script);
    return { result: {} };
  }

  async #run(script: Script): Promise<void> {
    const { folder, bindings, port, metadata } = script;
    const values = (type: string) => bindings.filter((binding) => binding.type === type);
    const classes = values('durable_object_namespace').map(({ name, class_name: className }) => ({ name, class_name: className! }));
    await writeFile(join(folder, 'wrangler.json'), JSON.stringify({
      name: 'server', main: join('server', metadata.main_module), no_bundle: true, compatibility_date: metadata.compatibility_date, compatibility_flags: metadata.compatibility_flags,
      rules: [{ type: 'CompiledWasm', globs: ['**/*.wasm'], fallthrough: false }],
      assets: { directory: 'assets', run_worker_first: ['/api/*'] }, vars: Object.fromEntries(values('plain_text').map(({ name, text }) => [name, text])),
      durable_objects: { bindings: classes }, exports: Object.fromEntries(classes.map(({ class_name: name }) => [name, { type: 'durable-object', storage: 'sqlite' }])),
      r2_buckets: values('r2_bucket').map(({ name, bucket_name: bucket }) => ({ binding: name, bucket_name: bucket })),
    }));
    await writeFile(join(folder, '.dev.vars'), values('secret_text').map(({ name, text }) => `${name}='${text}'\n`).join(''), { mode: 0o600 });
    const child = spawn(process.execPath, [WRANGLER, 'dev', '--port', String(port), '--inspector-port', '0', '--persist-to', join(folder, 'data'), '--show-interactive-dev-session=false'], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', XDG_CONFIG_HOME: join(folder, 'config') } });
    script.process = child;
    let said = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (text: Buffer) => { said += text.toString(); });
    for (let n = 0; n < 300; n += 1) {
      if (await fetch(`http://127.0.0.1:${port}/api/server`).then(({ ok }) => ok, () => false)) return;
      if (child.exitCode !== null) break;
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    throw new Error(`The server does not start: ${said}`);
  }
  async #halt(script: Script): Promise<void> {
    const { process: child } = script;
    script.process = null;
    if (!child || child.exitCode !== null) return;
    const ended = new Promise((resolve) => { child.on('close', resolve); });
    child.kill('SIGTERM');
    await ended;
  }
}
