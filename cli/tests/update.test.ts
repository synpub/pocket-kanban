import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, readdir, readFile, readlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../commands';
import { canGoBack, isNewer, Releases, type Version } from '../release';
import { Person } from './boards';
import { Computer, FakeCloud, VERSION } from './fakes';

vi.mock('node:os', async (original) => ({ ...await original<typeof import('node:os')>(), homedir: vi.fn() }));

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const KEY = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

/** The page of the releases. */
class Page {
  readonly files = new Map<string, Buffer>();
  #server!: Server;
  address = '';
  async start(): Promise<this> {
    this.#server = createServer(({ url }, response) => { const found = this.files.get(url!); response.writeHead(found ? 200 : 404).end(found); });
    await new Promise<void>((resolve) => { this.#server.listen(0, '127.0.0.1', resolve); });
    this.address = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
    return this;
  }
  stop(): void { this.#server.closeAllConnections(); this.#server.close(); }

  publish(archive: Buffer, version: Partial<Version> & { readonly archive?: object } = {}, key = privateKey): void {
    const about = { ...VERSION, version: '2.1.0', archive: { name: 'pocket-kanban.tar.gz', size: archive.length, sha256: createHash('sha256').update(archive).digest('hex') }, ...version };
    const content = Buffer.from(JSON.stringify(about));
    this.files.set('/latest/download/release.json', content);
    this.files.set('/latest/download/release.json.sig', Buffer.from(sign(null, content, key).toString('base64')));
    this.files.set(`/download/v${about.version}/pocket-kanban.tar.gz`, archive);
  }
}

let page: Page;
let cloud: FakeCloud;
let computer: Computer;
const cli = (...args: string[]): Promise<void> => run(computer.context, args);
async function archiveOf(version: Partial<Version> = {}): Promise<Buffer> {
  const folder = computer.path(`made-${Math.random()}`);
  await mkdir(folder);
  await writeFile(join(folder, 'version.json'), JSON.stringify({ ...VERSION, version: '2.1.0', ...version }));
  await writeFile(join(folder, 'cli.mjs'), '// the new one');
  execFileSync('tar', ['-czf', `${folder}.tar.gz`, '-C', folder, '.']);
  return readFile(`${folder}.tar.gz`);
}
const saved = async () => (await computer.home.servers())[0]!;

beforeEach(async () => {
  page = await new Page().start();
  cloud = new FakeCloud();
  computer = await new Computer(cloud).start({}, { address: page.address, key: KEY });
  vi.mocked(homedir).mockReturnValue(computer.path(''));
  computer.terminal.will(['Name of the server', '']);
  await cli('install');
  page.publish(await archiveOf());
});
afterEach(async () => { page.stop(); cloud.stop(); await computer.stop(); });

describe('a new version', () => {
  it('is said by status', async () => {
    await cli('status');
    expect(computer.terminal.text).toContain('2.1.0 is available');
  });

  it('is downloaded, put next to the others, and goes on by itself', async () => {
    await cli('update', '--server', 'pocket-kanban');
    const folder = join(computer.home.path, 'versions/2.1.0');
    expect(computer.restarts).toEqual([[folder, ['update', '--server', 'pocket-kanban']]]);
    expect(await readFile(join(folder, 'cli.mjs'), 'utf8')).toContain('new one');
    expect(await readlink(join(computer.home.path, 'current'))).toBe('versions/2.1.0');
    expect(await readdir(join(computer.home.path, 'tmp'))).toEqual([]);
    expect(cloud.at('pocket-kanban').version).toBe('2.0.0');
    await cli('update');
    expect(computer.restarts.length).toBe(2);
  });

  it('is refused if it is not signed with our key', async () => {
    const [archive, stranger] = [await archiveOf(), generateKeyPairSync('ed25519').privateKey];
    page.publish(archive, {}, stranger);
    await expect(cli('update')).rejects.toThrow('not signed');
    page.publish(archive);
    page.files.set('/latest/download/release.json', Buffer.from(JSON.stringify({ ...VERSION, version: '9.0.0' })));
    await expect(cli('update')).rejects.toThrow('not signed');
    page.files.set('/latest/download/release.json.sig', Buffer.from('nothing'));
    await expect(cli('update')).rejects.toThrow('not signed');
    await expect(new Releases(computer.home, page.address, '').latest()).rejects.toThrow('not signed');
  });

  it('is refused if it is not what was signed', async () => {
    const other = await archiveOf({ version: '6.6.6' });
    page.files.set('/download/v2.1.0/pocket-kanban.tar.gz', other);
    await expect(cli('update')).rejects.toThrow(/not arrived as it should|larger/);
    page.publish(other);
    await expect(cli('update')).rejects.toThrow('not what it says');
    page.publish(Buffer.from('not an archive'));
    await expect(cli('update')).rejects.toThrow('unpacked');
    page.publish(await archiveOf(), { version: '../../x' });
    await expect(cli('update')).rejects.toThrow('cannot be understood');
    expect((await readdir(join(computer.home.path, 'versions'))).sort()).toEqual(['2.0.0']);
    expect(await readdir(join(computer.home.path, 'tmp'))).toEqual([]);
  });

  it('is not installed if it is older, or if it needs another Node', async () => {
    page.publish(await archiveOf(), { version: '1.9.9' });
    await cli('update');
    expect(computer.terminal.text).toContain('up to date (2.0.0)');
    page.publish(await archiveOf(), { node: '99.0.0' });
    await expect(cli('update')).rejects.toThrow('newer copy of Node');
    page.files.clear();
    await expect(cli('update')).rejects.toThrow('cannot be downloaded (404)');
    page.stop();
    await expect(cli('update')).rejects.toThrow('GitHub does not answer');
  });
});

describe('the server', () => {
  it('is updated after a backup, and can go back', async () => {
    await Person.signUp(cloud.at('pocket-kanban').server);
    cloud.at('pocket-kanban').setup = { settings: { ...cloud.at('pocket-kanban').setup.settings, FILES_LIMIT: '7' }, bucket: null };
    await computer.become({ version: '2.1.0' });
    computer.terminal.will(['Update the server', true]);
    await cli('update');
    expect(cloud.deployments.at(-1)).toMatchObject({ version: '2.1.0', secrets: {}, setup: { settings: { FILES_LIMIT: '7' } } });
    expect((await readdir(computer.path(''))).filter((name) => name.endsWith('.tar'))).toEqual(['pocket-kanban-pocket-kanban-2027-01-02-030405.tar']);
    expect(await saved()).toMatchObject({ version: '2.1.0', previous: '2.0.0' });
    expect(computer.terminal.text).toContain('--undo');
    computer.terminal.will(['Go back', false], ['Go back', true]);
    await expect(cli('update', '--undo')).rejects.toThrow('not been changed');
    await cli('update', '--undo');
    expect(cloud.at('pocket-kanban').version).toBe('2.0.0');
    expect(await saved()).toMatchObject({ version: '2.0.0', previous: null });
    await expect(cli('update', '--undo')).rejects.toThrow('no update that can be undone');
  });

  it.each([{ data: 'two' }, { protocol: 2 }, { classes: ['Org', 'Board', 'Push'] }])('cannot go back across %o, and says it before', async (change) => {
    await computer.become({ version: '2.1.0', ...change });
    computer.terminal.will(['Update the server', false]);
    await expect(cli('update')).rejects.toThrow('not been changed');
    expect(computer.terminal.text).toContain('To go back, you would have to restore the backup');
    computer.terminal.will(['Update the server', true]);
    await cli('update');
    expect(await saved()).toMatchObject({ version: '2.1.0', previous: null });
    await expect(cli('update', '--undo')).rejects.toThrow('no update that can be undone');
  });

  it('can go back also from an update that never worked', async () => {
    await computer.become({ version: '2.1.0' });
    const hosted = cloud.at('pocket-kanban');
    const works = cloud.deploy.bind(cloud);
    cloud.deploy = async (account, deployment) => {
      await works(account, deployment);
      hosted.before = () => (hosted.version === '2.1.0' ? new Response('<html>', { status: 500 }) : null);
    };
    computer.terminal.will(['Update the server', true], ['Go back', true]);
    await expect(cli('update')).rejects.toThrow('does not answer yet');
    await cli('update', '--undo');
    expect(hosted.version).toBe('2.0.0');
    expect(await saved()).toMatchObject({ version: '2.0.0', previous: null });
  });

  it('can still go back when the update was only slow', async () => {
    await computer.become({ version: '2.1.0' });
    const hosted = cloud.at('pocket-kanban');
    computer.terminal.will(['Update the server', true]);
    cloud.failure = { when: 'after' };
    await expect(cli('update')).rejects.toThrow('connection was lost');
    expect(hosted.version).toBe('2.1.0');
    await cli('update');
    expect(await saved()).toMatchObject({ version: '2.1.0', previous: '2.0.0' });
  });

  it('that was updated from another computer is left as it is', async () => {
    cloud.at('pocket-kanban').version = '2.2.0';
    await computer.become({ version: '2.1.0' });
    await cli('update');
    expect(computer.terminal.text).toContain('newer than this program');
    expect((await saved()).version).toBe('2.2.0');
  });
});

it('compares versions as numbers', () => {
  expect([isNewer('2.10.0', '2.9.9'), isNewer('2.0.0', '2.0.0'), isNewer('1.9.9', '2.0.0'), isNewer('3.0.0', '2.9.9')]).toEqual([true, false, false, true]);
  expect(canGoBack(VERSION, { ...VERSION, classes: [...VERSION.classes, 'More'] })).toBe(true);
});
