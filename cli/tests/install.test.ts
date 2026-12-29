import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Browser, signUpAdmin } from '../../server/tests/helpers';
import { run } from '../commands';
import { sendsToHttps } from '../commands/domain';
import { ACCOUNT, Computer, FakeCloud, OTHER } from './fakes';

let cloud: FakeCloud;
let computer: Computer;
const others: Computer[] = [];
beforeEach(async () => {
  cloud = new FakeCloud();
  computer = await new Computer(cloud).start();
});
afterEach(async () => {
  cloud.stop();
  await Promise.all([computer, ...others.splice(0)].map((each) => each.stop()));
});
const another = async (version = {}): Promise<Computer> => { const made = await new Computer(cloud).start(version); others.push(made); return made; };
const FILE = `pocket-kanban.${ACCOUNT.id}.json`;
const cli = (...args: string[]): Promise<void> => run(computer.context, args);
/** From the whole link, which is what the page can read: it has no field for a token alone. */
const tokenIn = (text: string): string => /^ +https?:\/\/\S+\/setup#([\w-]+)$/m.exec(text)![1]!;
const install = async (): Promise<void> => { computer.terminal.will(['Name of the server', '']); await cli('install'); };
const firstAdmin = (token: string) => ({ token, firstName: 'Anna', lastName: 'Rossi', nickname: 'anna', password: 'plum-Tractor-42', org: { name: 'Acme', description: '' } });

describe('install', () => {
  it('makes a server, and a token that works', async () => {
    await install();
    const { server, secrets, address } = cloud.at('pocket-kanban');
    const [saved] = await computer.home.servers();
    expect(saved).toMatchObject({ name: 'pocket-kanban', version: '2.0.0', account: ACCOUNT, operatorKey: secrets.get('OPERATOR_KEY') });
    expect(saved!.operatorKey.length).toBeGreaterThanOrEqual(43);
    expect(address).toContain('127.0.0.1');
    expect(computer.terminal.text).toContain(`\n  ${saved!.address}/setup#`);
    await new Browser(server).ok('POST', '/api/setup', firstAdmin(tokenIn(computer.terminal.text)));
    expect(computer.terminal.text).not.toContain(saved!.operatorKey);
  });

  it('keeps the key where only this person can read it', async () => {
    await install();
    const folder = join(computer.home.path, 'servers');
    expect((await stat(join(folder, FILE))).mode & 0o777).toBe(0o600);
    expect((await stat(computer.home.path)).mode & 0o777).toBe(0o700);
    expect(await readdir(folder)).toEqual([FILE]);
  });

  it('helps who has no account, and one that has no name yet', async () => {
    Object.assign(cloud, { signedIn: null });
    cloud.names.clear();
    computer.terminal.will(['already have an account', false], ['ready', false], ['ready', true], ['Name of the account', 'Not Good!'], ['Name of the account', 'taken'], ['Name of the account', 'acme'], ['Name of the server', 'boards']);
    await cli('install');
    expect(computer.terminal.opened).toEqual([cloud.signUpPage]);
    expect(cloud.signIns).toEqual(['servers']);
    expect((await computer.home.servers())[0]!.address).toBe('http://boards.acme.example');
    expect(computer.terminal.left).toEqual([]);
  });

  it('asks which account, if there are several', async () => {
    cloud.signedIn = [OTHER, ACCOUNT];
    computer.terminal.will(['Which account', 'Acme'], ['Name of the server', '']);
    await cli('install');
    expect(cloud.at('pocket-kanban', ACCOUNT)).toBeDefined();
  });

  it.each(['before', 'after'] as const)('goes on after stopping %s the server is there, and never makes two', async (when) => {
    cloud.failure = { when };
    await expect(install()).rejects.toThrow();
    await expect(cli('status')).rejects.toThrow('not complete');
    const key = (await computer.home.servers())[0]!.operatorKey;
    await cli('install');
    expect(cloud.hosted.size).toBe(1);
    expect(await computer.home.servers()).toEqual([expect.objectContaining({ operatorKey: key, version: '2.0.0' })]);
    await cli('status');
  });

  it('never takes the place of something else', async () => {
    await (await another()).context.cloud.deploy(ACCOUNT, { name: 'pocket-kanban', folder: '', version: '1', secrets: {}, setup: { settings: {}, bucket: null } });
    computer.terminal.will(['Name of the server', ''], ['Name of the server', 'boards']);
    await cli('install');
    expect(cloud.at('pocket-kanban').secrets.size).toBe(0);
    expect(cloud.at('boards').secrets.size).toBe(1);
  });

  it('does not touch what has taken its name while it was stopped', async () => {
    cloud.failure = { when: 'before' };
    await expect(install()).rejects.toThrow();
    await (await another()).context.cloud.deploy(ACCOUNT, { name: 'pocket-kanban', folder: '', version: '1', secrets: { MINE: 'x' }, setup: { settings: { COLOR: 'red' }, bucket: null } });
    await expect(cli('install')).rejects.toMatchObject({ message: expect.stringContaining('something else'), advice: expect.stringContaining('connect') });
    expect(cloud.at('pocket-kanban')).toMatchObject({ version: '1', setup: { settings: { COLOR: 'red' } } });
    computer.terminal.will(['forget it', true]);
    await cli('remove');
    expect(cloud.at('pocket-kanban').secrets.get('MINE')).toBe('x');
    expect(await computer.home.servers()).toEqual([]);
  });

  it('keeps apart two servers with the same name, on two accounts', async () => {
    await install();
    cloud.names.set(OTHER.id, 'other');
    cloud.signedIn = cloud.next = [OTHER];
    computer.terminal.will(['Install another one', true], ['Name of the server', '']);
    await cli('install');
    const servers = await computer.home.servers();
    expect(servers.map(({ account }) => account?.id).sort()).toEqual([ACCOUNT.id, OTHER.id]);
    computer.terminal.will(['Which server', 'other.example']);
    await cli('status', '--server', 'pocket-kanban');
    expect(computer.terminal.left).toEqual([]);
  });

  it('makes a second one only if asked', async () => {
    await install();
    computer.terminal.will(['Install another one', false]);
    await cli('install');
    expect(cloud.hosted.size).toBe(1);
    computer.terminal.will(['Install another one', true], ['Name of the server', 'second'], ['Which server', 'second']);
    await cli('install');
    await cli('token');
    expect(computer.terminal.left).toEqual([]);
    await cli('status', '--server', 'second');
    await expect(cli('status', '--server', 'third')).rejects.toThrow('does not know');
  });
});

describe('token', () => {
  it('lets an admin who is locked out come back', async () => {
    await install();
    const { server } = cloud.at('pocket-kanban');
    await signUpAdmin(server);
    await cli('token');
    expect(computer.terminal.text).toContain('new password');
    expect((await new Browser(server).call('GET', '/api/setup')).status).not.toBe(500);
  });
});

describe('status', () => {
  it('shows what there is, and what is almost full', async () => {
    await install();
    await cli('status');
    expect(computer.terminal.text).toContain('not created yet');
    await signUpAdmin(cloud.at('pocket-kanban').server);
    cloud.at('pocket-kanban').setup = { settings: { ...cloud.at('pocket-kanban').setup.settings, FILES_PLACE: 'r2', FILES_LIMIT: '0' }, bucket: null };
    await cli('status');
    expect(computer.terminal.text).toMatch(/Org +Acme/);
    expect(computer.terminal.text).toMatch(/People +1/);
    expect(computer.terminal.text).toContain('almost full');
    expect(computer.terminal.text).toContain('could not be checked');
  });

  it('says it clearly when the server does not answer, or does not know the key', async () => {
    await install();
    const hosted = cloud.at('pocket-kanban');
    hosted.before = () => new Response(null, { status: 599 });
    await expect(cli('status')).rejects.toThrow('does not answer');
    hosted.before = () => new Response('<html>', { status: 429 });
    await expect(cli('status')).rejects.toThrow('daily limit');
    hosted.before = () => new Response('<html>');
    await expect(cli('status')).rejects.toThrow('does not understand');
    hosted.before = () => null;
    hosted.secrets.set('OPERATOR_KEY', 'another');
    await expect(cli('status')).rejects.toThrow('does not recognize');
  });
});

describe('what the server says', () => {
  it('cannot control the terminal', async () => {
    await install();
    const hosted = cloud.at('pocket-kanban');
    hosted.version = '2.0.0\\u001b[2J';
    await expect(cli('status')).rejects.toThrow('does not understand');
    hosted.version = '2.0.0';
    hosted.before = ({ url }) => (url.endsWith('/setup-token') ? Response.json({ data: { token: 'a\u001b[2J', expiresAt: 1 } }) : null);
    await expect(cli('token')).rejects.toThrow('does not understand');
  });
});

describe('connect', () => {
  it('gives a new key to another computer, and the old one stops working', async () => {
    await install();
    const second = await another();
    second.terminal.will(['Name of the server', ''], ['Go on', true]);
    await run(second.context, ['connect']);
    await run(second.context, ['status']);
    await expect(cli('status')).rejects.toThrow('does not recognize');
    computer.terminal.will(['Go on', true]);
    await cli('connect', '--server', 'pocket-kanban');
    await cli('status');
  });

  it('touches nothing that is not a server of ours', async () => {
    await install();
    const hosted = cloud.at('pocket-kanban');
    const second = await another();
    await expect(run(second.context, ['connect', '--server', 'boards'])).rejects.toThrow('there is no server');
    hosted.before = () => new Response('Another site');
    await expect(run(second.context, ['connect', '--server', 'pocket-kanban'])).rejects.toThrow('is not a server of Pocket Kanban');
    hosted.before = () => null;
    second.terminal.will(['Go on', false]);
    await expect(run(second.context, ['connect', '--server', 'pocket-kanban'])).rejects.toThrow('Nothing has been changed');
    expect(await second.home.servers()).toEqual([]);
    await cli('status');
  });
});

describe('the account', () => {
  it('must be the one of the server', async () => {
    await install();
    cloud.signedIn = [OTHER];
    computer.terminal.will(['Sign in again', false]);
    await expect(cli('storage')).rejects.toThrow('Nothing has been changed');
    computer.terminal.will(['Sign in again', true], ['Where should they be', 'Leave all']);
    await cli('storage');
    cloud.signedIn = cloud.next = [OTHER];
    computer.terminal.will(['Sign in again', true]);
    await expect(cli('storage')).rejects.toThrow('not the account');
  });

  it('says it when signing in did not work', async () => {
    Object.assign(cloud, { signedIn: null, next: null });
    computer.terminal.will(['already have an account', true]);
    await expect(cli('install')).rejects.toThrow('not signed in');
  });
});

describe('remove', () => {
  it('deletes only the server that was installed, not what has its name now', async () => {
    await install();
    await cloud.remove(ACCOUNT, 'pocket-kanban');
    await (await another()).context.cloud.deploy(ACCOUNT, { name: 'pocket-kanban', folder: '', version: '1', secrets: {}, setup: { settings: {}, bucket: null } });
    computer.terminal.will(['forget it', false]);
    await expect(cli('remove')).rejects.toThrow('Nothing has been changed');
    expect(await computer.home.servers()).toHaveLength(1);
    computer.terminal.will(['forget it', true]);
    await cli('remove');
    expect(cloud.at('pocket-kanban')).toBeDefined();
    expect(await computer.home.servers()).toEqual([]);
  });

  it('is the same for the other commands', async () => {
    await install();
    cloud.at('pocket-kanban').setup = { settings: {}, bucket: null };
    await expect(cli('storage')).rejects.toThrow('something else');
    await expect(cli('domain', 'kanban.example.com')).rejects.toThrow('something else');
    expect(cloud.domains).toEqual([]);
    await cloud.remove(ACCOUNT, 'pocket-kanban');
    await expect(cli('storage')).rejects.toThrow('no longer');
  });
});

describe('domain', () => {
  it('adds an address, and checks that nothing travels in clear', async () => {
    await install();
    computer.terminal.will(['Address', 'not a domain'], ['Address', 'Kanban.Example.com']);
    await cli('domain');
    await expect(cli('domain', 'nothing')).rejects.toThrow('Write it like this');
    expect(cloud.domains).toEqual(['kanban.example.com']);
    expect(cloud.signIns).toEqual(['domains']);
    expect((await computer.home.servers())[0]).toMatchObject({ address: 'https://kanban.example.com', domain: 'kanban.example.com' });
    expect(computer.terminal.text).toContain('Always Use HTTPS');
    await cli('status');
  });

  it('is sent to HTTPS only by an answer that does it', async () => {
    const answers = (status: number, location?: string) => async () => new Response(null, { status, headers: location ? { location } : {} });
    expect(await sendsToHttps('a.example', answers(301, 'https://a.example/'))).toBe(true);
    expect(await sendsToHttps('a.example', answers(301, 'https://b.example/'))).toBe(false);
    expect(await sendsToHttps('a.example', answers(301, 'http://a.example/x'))).toBe(false);
    expect(await sendsToHttps('a.example', answers(200))).toBe(false);
    expect(await sendsToHttps('a.example', answers(301))).toBe(false);
  });
});

describe('the command line', () => {
  it('explains itself, and refuses what it does not know', async () => {
    await cli();
    await cli('--help');
    expect(computer.terminal.text).toContain('pocket-kanban restore <file>');
    await cli('version');
    await cli('--version');
    expect(computer.terminal.lines.slice(-2)).toEqual(['2.0.0', '2.0.0']);
    for (const wrong of [['nothing'], ['toString'], ['status', 'x'], ['install', '--undo'], ['--what'], ['backup', 'a', 'b']]) await expect(cli(...wrong)).rejects.toThrow('not a command');
    await expect(cli('status')).rejects.toThrow('no server yet');
  });
});
