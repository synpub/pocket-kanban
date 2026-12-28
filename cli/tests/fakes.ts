import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SAME_ACCOUNT, type Place } from '../../server/core/files/place';
import { S3Place } from '../../server/core/files/s3';
import { fileSettings } from '../../server/core/files/settings';
import { newServer, OPERATOR, type TestServer } from '../../server/tests/helpers';
import type { Account, Cloud, Deployment, Setup } from '../cloud';
import { ServerClient } from '../client';
import type { Context } from '../context';
import { Home } from '../home';
import { Problem } from '../problem';
import { Releases, VERSION_FILE, type Version } from '../release';
import type { Progress, Terminal } from '../terminal';

type Answer = string | boolean;

/** Whoever is using the CLI: the answers are given before, each to a question that contains some words. */
export class FakeTerminal implements Terminal {
  readonly lines: string[] = [];
  readonly opened: string[] = [];
  #answers: (readonly [string, Answer])[] = [];

  will(...answers: readonly (readonly [string, Answer])[]): void { this.#answers.push(...answers); }
  get left(): readonly string[] { return this.#answers.map(([question]) => question); }
  get text(): string { return this.lines.join('\n'); }

  #answer(question: string): Answer {
    this.lines.push(`? ${question}`);
    const next = this.#answers.shift();
    if (!next || !question.toLowerCase().includes(next[0].toLowerCase())) throw new Error(`Nobody was expecting: ${question} (but: ${next?.[0] ?? 'nothing'})`);
    return next[1];
  }

  say(text = ''): void { this.lines.push(text); }
  step(text: string): void { this.say(text); }
  warn(text: string): void { this.say(`! ${text}`); }
  async ask(question: string, { initial = '', check = () => null }: Parameters<Terminal['ask']>[1] = {}): Promise<string> {
    for (;;) {
      const answer = String(this.#answer(question)) || initial;
      const wrong = check(answer);
      if (!wrong) return answer;
      this.say(wrong);
    }
  }
  async askSecret(question: string): Promise<string> { return String(this.#answer(question)); }
  async confirm(question: string): Promise<boolean> { return this.#answer(question) === true; }
  async choose<T>(question: string, options: readonly { readonly label: string; readonly value: T }[]): Promise<T> {
    const answer = String(this.#answer(question));
    const found = options.find(({ label }) => label.includes(answer));
    if (!found) throw new Error(`There is no ${answer} among: ${options.map(({ label }) => label).join(' | ')}`);
    return found.value;
  }
  progress(): Progress { return { to: () => {}, end: () => {} }; }
  open(address: string): void { this.opened.push(address); }
}

/** A server on this computer, as Cloudflare would run it after each deployment. */
export class Hosted {
  readonly secrets = new Map<string, string>();
  setup: Setup = { settings: {}, bucket: null };
  version = '';
  address = '';
  /** What happens to a request before the server sees it: an answer, or null to go on. */
  before: (request: Request) => Response | null | Promise<Response | null> = () => null;
  server!: TestServer;
  readonly #http: Server;

  constructor(private readonly bucket: Place | null) {
    this.#http = createServer(async (incoming, outgoing) => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of incoming) chunks.push(chunk as Uint8Array);
      const body = chunks.length ? { body: Buffer.concat(chunks) } : {};
      const response = await this.#serve(new Request(`${this.address}${incoming.url}`, { method: incoming.method!, headers: incoming.headers as Record<string, string>, ...body }));
      if (!response) return outgoing.destroy();
      outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
    });
  }

  get #files() { return fileSettings({ place: this.setup.settings.FILES_PLACE, limit: this.setup.settings.FILES_LIMIT, storages: [...this.secrets].flatMap(([name, text]) => (name.startsWith('FILES_STORAGE_') ? [text] : [])) }); }

  async start(): Promise<this> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- it is read again at each request
    const host = this;
    const outside = (): ReadonlyMap<string, Place> => new Map<string, Place>([...(this.setup.bucket && this.bucket ? [[SAME_ACCOUNT, this.bucket] as const] : []), ...this.#files.storages.map((settings) => [settings.id, new S3Place(settings)] as const)]);
    this.server = await newServer({
      files: { get place() { return host.#files.place; }, get limit() { return host.#files.limit; } },
      places: { get current() { return host.#files.place; }, get outside() { return outside(); } },
    });
    await new Promise<void>((resolve) => { this.#http.listen(0, '127.0.0.1', resolve); });
    this.address = `http://127.0.0.1:${(this.#http.address() as AddressInfo).port}`;
    return this;
  }
  stop(): void { this.#http.closeAllConnections(); this.#http.close(); }

  async #serve(request: Request): Promise<Response | null> {
    const early = await this.before(request);
    if (early) return early.status === 599 ? null : early;
    // The test server always has the same key and the same version.
    const headers = new Headers(request.headers);
    headers.set('cf-connecting-ip', '203.0.113.9');
    if (headers.has('authorization')) headers.set('authorization', headers.get('authorization') === `Bearer ${this.secrets.get('OPERATOR_KEY')}` ? `Bearer ${OPERATOR}` : 'Bearer another');
    const response = await this.server.serve(new Request(request, { headers })).catch(() => Response.json({ error: { code: 'failed' } }, { status: 500 }));
    if (!/\/api\/(?:server|operator\/status)$/.test(request.url)) return response;
    return new Response((await response.text()).replace('"version":"2.0.0"', `"version":"${this.version}"`), response);
  }
}

export const ACCOUNT: Account = { id: 'a'.repeat(32), name: 'Acme' };
export const OTHER: Account = { id: 'b'.repeat(32), name: 'Other' };

export class FakeCloud implements Cloud {
  readonly signUpPage = 'https://cloud.example/sign-up';
  readonly bucketPage = (): string => 'https://cloud.example/buckets';
  readonly httpsPage = (): string => 'https://cloud.example/https';
  readonly hosted = new Map<string, Hosted>();
  readonly names = new Map<string, string>([[ACCOUNT.id, 'acme']]);
  readonly buckets = new Set<string>();
  readonly domains: string[] = [];
  readonly deployments: Deployment[] = [];
  readonly signIns: string[] = [];
  signedIn: readonly Account[] | null = [ACCOUNT];
  rights = ['servers'];
  /** Who will sign in the next time. */
  next: readonly Account[] = [ACCOUNT];
  taken = ['taken'];
  bucket: Place | null = null;
  /** What goes wrong at the next deployment. */
  failure: { readonly when: 'before' | 'after' } | null = null;

  #key = ({ id }: Account, name: string): string => `${id}/${name}`;
  at(name: string, account = ACCOUNT): Hosted { return this.hosted.get(this.#key(account, name))!; }
  stop(): void { this.hosted.forEach((hosted) => hosted.stop()); }

  async isSignedIn(right = 'servers'): Promise<boolean> { return this.signedIn !== null && this.rights.includes(right); }
  async signIn(right = 'servers'): Promise<void> { this.signIns.push(right); this.signedIn = this.next; this.rights = ['servers', right]; }
  async signOut(): Promise<void> { this.signedIn = null; }
  async accounts(): Promise<readonly Account[]> { return this.signedIn ?? []; }
  async ownName({ id }: Account): Promise<string | null> { return this.names.get(id) ?? null; }
  async takeName({ id }: Account, name: string): Promise<boolean> { if (this.taken.includes(name)) return false; this.names.set(id, name); return true; }
  addressOf(ownName: string, server: string): string {
    const account = [...this.names].find(([, name]) => name === ownName)![0];
    // It has to be known before the server is there.
    return this.hosted.get(`${account}/${server}`)?.address ?? `http://${server}.${ownName}.example`;
  }
  async find(account: Account, name: string): Promise<Setup | null> { return this.hosted.get(this.#key(account, name))?.setup ?? null; }
  async deploy(account: Account, deployment: Deployment): Promise<void> {
    const failure = this.failure;
    this.failure = null;
    if (failure?.when === 'before') throw new Problem('Cloudflare has refused.');
    this.deployments.push(deployment);
    const key = this.#key(account, deployment.name);
    const hosted = this.hosted.get(key) ?? await new Hosted(this.bucket).start();
    this.hosted.set(key, hosted);
    Object.entries(deployment.secrets).forEach(([name, value]) => hosted.secrets.set(name, value));
    [hosted.setup, hosted.version] = [deployment.setup, deployment.version];
    if (failure) throw new Problem('The connection was lost.');
  }
  async setSecret(account: Account, server: string, name: string, value: string): Promise<void> { this.at(server, account).secrets.set(name, value); }
  async deleteSecret(account: Account, server: string, name: string): Promise<void> { this.at(server, account).secrets.delete(name); }
  async remove(account: Account, name: string): Promise<void> { this.at(name, account).stop(); this.hosted.delete(this.#key(account, name)); }
  async addDomain(_: Account, _server: string, domain: string): Promise<void> { this.domains.push(domain); }
  async createBucket(_: Account, name: string): Promise<void> { this.buckets.add(name); }
}

export const VERSION: Version = { version: '2.0.0', protocol: 1, data: 'one', classes: ['Org', 'Board'], node: '22.13.0' };

/** A computer with the CLI on it. */
export class Computer {
  readonly terminal = new FakeTerminal();
  readonly restarts: (readonly [string, readonly string[]])[] = [];
  home!: Home;
  context!: Context;
  #folder = '';

  constructor(readonly cloud: FakeCloud) {}

  async start(version: Partial<Version> = {}, releases?: { readonly address: string; readonly key: string }): Promise<this> {
    this.#folder = await mkdtemp(join(tmpdir(), 'pocket-kanban-cli-'));
    this.home = new Home(join(this.#folder, 'home'));
    const own = { ...VERSION, ...version };
    const { terminal, home, cloud } = this;
    this.context = {
      terminal, home, cloud, program: await this.addVersion(own), releases: new Releases(home, releases?.address ?? 'http://127.0.0.1:9', releases?.key ?? ''),
      // Where a server is, only the cloud knows: its name is in the address.
      clientOf: ({ address, operatorKey }) => new ServerClient(this.#real(address), operatorKey, 1),
      now: () => Date.UTC(2027, 0, 2, 3, 4, 5), wait: async () => {}, restart: async (folder, args) => { this.restarts.push([folder, args]); },
    };
    return this;
  }
  #real(address: string): string {
    const { hostname, protocol } = new URL(address);
    if (protocol === 'https:') return [...this.cloud.hosted.values()][0]!.address;
    const [server, ownName] = hostname.split('.');
    const account = [...this.cloud.names].find(([, name]) => name === ownName)?.[0];
    return this.cloud.hosted.get(`${account}/${server}`)?.address ?? address;
  }

  async addVersion(version: Version): Promise<string> {
    const folder = join(await this.home.folder('versions'), version.version);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, VERSION_FILE), JSON.stringify(version));
    return folder;
  }
  /** The same computer, after the program has been updated. */
  async become(version: Partial<Version>): Promise<void> { this.context = { ...this.context, program: await this.addVersion({ ...VERSION, ...version }) }; }
  path(name: string): string { return join(this.#folder, name); }
  async stop(): Promise<void> { await rm(this.#folder, { recursive: true, force: true }); }
}
