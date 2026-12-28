import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile as read, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../../src/model/ids';
import { PROTOCOL } from '../../src/sync/protocol';
import { FakeS3 } from '../../server/tests/fake-s3';
import { Browser, PASSWORD } from '../../server/tests/helpers';
import { FakeCloudflare } from './fake-cloudflare';
import { inTerminal, Site, type Answers, type Ran } from './site';

/**
 * The whole story, as whoever installs a server lives it: the script, the CLI, Wrangler, and the server in Cloudflare's
 * local runtime. Only Cloudflare, GitHub and the site of Node are not the real ones.
 */
/** With all that could go wrong in a script. */
const HOME = 'home of "somebody\'s"';
const FILE = `servers/pocket-kanban.${'a'.repeat(32)}.json`;
const PLATFORM = `${process.platform}-${process.arch}`;
let folder: string;
let site: Site;
let port: number;
let cloudflare: FakeCloudflare;
let s3: FakeS3;
const account = 'a'.repeat(32);
const shaOf = (content: Uint8Array): string => createHash('sha256').update(content).digest('hex');

/** In a real terminal, in a home of its own. */
const inHome = (command: readonly string[], answers: Answers = [], more: Readonly<Record<string, string>> = {}): Promise<Ran> => inTerminal(command, answers, {
  HOME: join(folder, HOME), LANG: 'en_US.UTF-8', TZ: 'UTC',
  POCKET_KANBAN_CLOUDFLARE_TOKEN: 'a-token', CLOUDFLARE_API_BASE_URL: cloudflare.address, POCKET_KANBAN_ADDRESS: `http://127.0.0.1:${port}`, ...more,
});
const home = (...path: string[]): string => join(folder, HOME, '.pocket-kanban', ...path);
const runScript = (answers?: Answers, more?: Readonly<Record<string, string>>): Promise<Ran> => inHome(['sh', '-c', `curl -fsS ${site.address}/latest/download/install.sh | sh`], answers, more);
const cli = async (args: readonly string[], answers?: Answers, more?: Readonly<Record<string, string>>): Promise<string> => {
  const { code, text } = await inHome([home('bin/pocket-kanban'), ...args], answers, more);
  if (code) throw new Error(text);
  return text;
};

const browserOn = (where: number): Browser => new Browser({ serve: async (request) => fetch(request.url, { method: request.method, headers: request.headers, ...(request.method === 'GET' ? {} : { body: await request.arrayBuffer() }) }) }, undefined, `http://127.0.0.1:${where}`);

/** The copy of Node that is running, which on some computers cannot be moved: only something that starts it. */
async function makeNode(): Promise<{ readonly version: string; readonly platform: string; readonly sha: string }> {
  const name = `node-v${process.versions.node}-${PLATFORM}`;
  const made = join(folder, 'node');
  await mkdir(join(made, name, 'bin'), { recursive: true });
  await writeFile(join(made, name, 'bin/node'), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`);
  await chmod(join(made, name, 'bin/node'), 0o755);
  await writeFile(join(made, name, 'LICENSE'), 'The license');
  execFileSync('tar', ['-czf', site.path(`${name}.tar.gz`), '-C', made, name]);
  return { version: process.versions.node, platform: PLATFORM, sha: shaOf(await read(site.path(`${name}.tar.gz`))) };
}

let node: Awaited<ReturnType<typeof makeNode>>;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pocket-kanban-program-'));
  await mkdir(join(folder, HOME));
  [site, cloudflare, s3] = await Promise.all([new Site().start(), new FakeCloudflare().start(), new FakeS3().start()]);
  [node, port] = [await makeNode(), await cloudflare.portOf(account, 'pocket-kanban')];
  await site.publish('2.0.0', node);
}, 60_000);
afterAll(async () => {
  await Promise.all([site.stop(), cloudflare.stop(), s3.stop()]);
  await rm(folder, { recursive: true, force: true });
});

let anna: Browser;
let board: string;
let sha: string;
const content = randomBytes(2_500_000);
const history = async (browser: Browser): Promise<unknown> => (await browser.ok('GET', `/api/boards/${board}/history?before=${2 ** 48}&count=50`)).rows;
const readFrom = async (browser: Browser, where: number): Promise<string> =>
  shaOf(new Uint8Array(await (await fetch(`http://127.0.0.1:${where}/api/boards/${board}/files/${sha}`, { headers: { cookie: browser.cookie! } })).arrayBuffer()));

async function work(): Promise<void> {
  board = (await anna.ok('POST', '/api/boards', { name: 'Alpha' })).id;
  const { ticket } = await anna.ok('POST', `/api/boards/${board}/ticket`);
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/boards/${board}/connect?ticket=${ticket}`);
  const news = (type: string): Promise<void> => new Promise((resolve) => { socket.addEventListener('message', ({ data }) => { if (JSON.parse(String(data)).t === type) resolve(); }); });
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const state = news('part');
  socket.send(JSON.stringify({ t: 'hello', v: PROTOCOL, generation: null, after: 0, pending: [] }));
  await state;
  sha = shaOf(content);
  const sent = await fetch(`http://127.0.0.1:${port}/api/boards/${board}/files/${sha}`, { method: 'PUT', headers: { cookie: anna.cookie!, origin: `http://127.0.0.1:${port}` }, body: content });
  expect(sent.status).toBe(200);
  const [col, card] = [newId(), newId()];
  const done = news('news');
  socket.send(JSON.stringify({ t: 'send', batches: [{ id: newId(), kind: 'do', ops: [
    { t: 'col.add', id: col, name: 'To do', pos: 'a0' }, { t: 'card.add', id: card, col, title: 'Perché no? 🎉', pos: 'a0' },
    { t: 'file.add', card, id: newId(), name: 'notes.txt', mime: 'text/plain', size: content.length, sha },
  ] }] }));
  await done;
  socket.close();
}

describe('from nothing to a server that works', () => {
  it('does nothing if only a part of the script has arrived', async () => {
    const script = await read(site.path('2.0.0/install.sh'), 'utf8');
    for (const part of [0.3, 0.6, 0.9, 0.99]) {
      await writeFile(join(folder, 'part.sh'), script.slice(0, Math.floor(script.length * part)));
      await inHome(['sh', join(folder, 'part.sh')]);
    }
    await expect(stat(home())).rejects.toThrow();
  });

  it('refuses what is not what it should be', async () => {
    const [path, archive] = [site.path('2.0.0/pocket-kanban.tar.gz'), await read(site.path('2.0.0/pocket-kanban.tar.gz'))];
    await writeFile(path, Buffer.concat([archive.subarray(0, -1), Buffer.from([archive.at(-1)! ^ 1])]));
    const { code, text } = await runScript();
    expect([code, text]).toEqual([1, expect.stringContaining('is not what it should be')]);
    await writeFile(path, archive);
    expect((await readdir(home())).sort()).toEqual(['node']);
  });

  it('goes on after an upload that was lost', async () => {
    cloudflare.isFailing = true;
    const { code, text } = await runScript([['Name of the account', 'taken'], ['Name of the account', 'acme'], ['Name of the server', '']]);
    expect(code).toBe(1);
    expect(text).toContain('Cloudflare has refused');
    expect(cloudflare.scripts.size).toBe(0);
    const again = await cli(['install']);
    expect(again).toContain('going on from where it was');
    expect(cloudflare.scripts.size).toBe(1);

    anna = browserOn(port);
    const token = /Setup token: +(\S+)/.exec(again)![1]!;
    await anna.ok('POST', '/api/setup', { token, firstName: 'Anna', lastName: 'Rossi', nickname: 'anna', password: PASSWORD, org: { name: 'Acme', description: '' } });
    await work();
    const page = await fetch(`http://127.0.0.1:${port}/setup`);
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('leaves the secrets only where they have to be', async () => {
    const { operatorKey } = JSON.parse(await read(home(FILE), 'utf8')) as { operatorKey: string };
    expect(cloudflare.scripts.get(`${account}/pocket-kanban`)!.bindings).toContainEqual({ type: 'secret_text', name: 'OPERATOR_KEY', text: operatorKey });
    expect(await readdir(home('tmp'))).toEqual([]);
    const found = execFileSync('grep', ['-rlF', operatorKey, home()], { encoding: 'utf8' }).trim().split('\n');
    expect(found).toEqual([home(FILE)]);
    for (const path of ['', FILE]) expect((await stat(home(path))).mode & 0o077).toBe(0);
    // Whatever the person does with their own Wrangler is not touched.
    await expect(stat(join(folder, HOME, '.wrangler'))).rejects.toThrow();
  });

  it('can be run again, and puts the command where the shell finds it', async () => {
    const bin = join(folder, HOME, '.local/bin');
    await mkdir(bin, { recursive: true });
    const { code, text } = await runScript([], { PATH: `${bin}:${process.env.PATH}` });
    expect([code, text]).toEqual([0, expect.stringContaining('  pocket-kanban install')]);
    expect(await inHome([join(bin, 'pocket-kanban'), 'version'])).toEqual({ code: 0, text: '2.0.0\r\n' });
    expect(text).not.toContain('Downloading');
  });

  it('needs a terminal only when it has to ask', async () => {
    expect(execFileSync(home('bin/pocket-kanban'), ['help'], { encoding: 'utf8' })).toContain('pocket-kanban restore <file>');
  });
});

describe('a server that is used', () => {
  it('shows its status', async () => {
    const text = await cli(['status']);
    expect(text).toMatch(/Org +Acme/);
    expect(text).toMatch(/Attachments +2.5 MB of 3.2 GB/);
  });

  it('moves the attachments outside, and back, through the runtime of Cloudflare', async () => {
    const { endpoint, bucket, region, keyId, secret } = s3.settings;
    const text = await cli(['storage'], [['Number', '1'], ['Endpoint', endpoint], ['Name of the bucket', bucket], ['Region', region], ['Key ID', keyId], ['Application key', secret]]);
    expect(text).toContain('in the external storage');
    expect(text).not.toContain(secret);
    expect([...s3.stored.values()].filter(({ hidden }) => !hidden).map(({ body }) => shaOf(body))).toEqual([sha]);
    expect(await readFrom(anna, port)).toBe(sha);

    await cli(['storage'], [['Number', '3'], ['Is it active', 'y']]);
    expect([...cloudflare.buckets]).toEqual([expect.stringMatching(/^pocket-kanban-[0-9a-f]{8}$/)]);
    expect(await cli(['status'])).toContain('of 10 GB');
    expect(await readFrom(anna, port)).toBe(sha);

    await cli(['storage'], [['Number', '4']]);
    expect(await cli(['status'])).toContain('of 3.2 GB');
    expect(await readFrom(anna, port)).toBe(sha);
  });

  it('is updated after a backup, only with what is signed, and can go back', async () => {
    await site.publish('2.1.0', node);
    const signature = site.path('2.1.0/release.json.sig');
    const good = await read(signature, 'utf8');
    await writeFile(signature, Buffer.alloc(64).toString('base64'));
    await expect(cli(['update'])).rejects.toThrow('not signed');
    await writeFile(signature, good);
    expect(await cli(['status'])).toContain('2.1.0 is available');
    const text = await cli(['update'], [['Update the server', 'y']]);
    expect(text).toContain('Done: the server has version 2.1.0');
    expect(text).toMatch(/Saved: 1 board, 1 person, 1 attachment/);
    expect(await cli(['version'])).toBe('2.1.0\r\n');
    expect(await cli(['update', '--undo'], [['Go back', 'y']])).toContain('Done: the server has version 2.0.0');
    expect(await readFrom(anna, port)).toBe(sha);
  });

  it('can be managed from another computer, with a new key', async () => {
    await cli(['connect'], [['Name of the server', ''], ['Go on', '']]);
    await cli(['status']);
  });

  it('is restored on another one, with everything (criterion 8)', async () => {
    const file = join(folder, 'backup.tar');
    expect(await cli(['backup', file])).toContain('Keep this file safe');
    const before = await history(anna);
    const second = await cloudflare.portOf(account, 'second');
    const there = { POCKET_KANBAN_ADDRESS: `http://127.0.0.1:${second}` };
    await cli(['install'], [['Install another one', 'y'], ['Name of the server', 'second']], there);
    const text = await cli(['restore', file, '--server', 'second'], [['Restore it on', 'y']]);
    expect(text).toContain('people can sign in');
    const browser = browserOn(second);
    await browser.ok('POST', '/api/sign-in', { nickname: 'anna', password: PASSWORD });
    expect(await history(browser)).toEqual(before);
    expect(await readFrom(browser, second)).toBe(sha);
    await expect(cli(['restore', file, '--server', 'second'])).rejects.toThrow('already in use');
  });

  it('is removed only by who writes its name', async () => {
    await cli(['remove', '--server', 'second'], [['Make a backup', 'n'], ['type its name', 'second']]);
    expect([...cloudflare.scripts.keys()]).toEqual([`${account}/pocket-kanban`]);
    expect(await readdir(home('servers'))).toEqual([basename(FILE)]);
  });
});
