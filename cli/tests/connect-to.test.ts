import { afterEach, beforeEach, expect, it } from 'vitest';
import { run } from '../commands';
import { Person, signIn } from './boards';
import { Computer, FakeCloud, Hosted, VERSION } from './fakes';
import type { Releases } from '../release';

const KEY = 'k'.repeat(64);
let cloud: FakeCloud;
let computer: Computer;
let own: Hosted;
const cli = (...args: string[]): Promise<void> => run(computer.context, args);

beforeEach(async () => {
  cloud = new FakeCloud();
  computer = await new Computer(cloud).start();
  own = await new Hosted(null).start();
  own.version = '1.9.0';
  own.secrets.set('OPERATOR_KEY', KEY);
});
afterEach(async () => { own.stop(); cloud.stop(); await computer.stop(); });

const connect = async (): Promise<void> => {
  computer.terminal.will(['A name for it', 'home'], ['OPERATOR_KEY', KEY]);
  await cli('connect', own.address);
};

it('manages a server that is not on Cloudflare, with the key that it was given', async () => {
  await connect();
  expect(await computer.home.servers()).toMatchObject([{ name: 'home', account: null, address: own.address, version: '1.9.0' }]);
  await cli('status');
  expect(computer.terminal.text).toContain('a computer of yours');
  await cli('token');
  expect(computer.terminal.text).toContain(`\n  ${own.address}/setup#`);
  expect(computer.terminal.text).not.toContain(KEY);
  expect(cloud.signIns).toEqual([]);
});

it('takes a backup from there to Cloudflare, and back', async () => {
  await connect();
  await Person.signUp(own.server);
  await cli('backup', computer.path('one.tar'));
  computer.terminal.will(['already has a server', true], ['Name of the server', 'second'], ['Restore it on', true]);
  await cli('install');
  await cli('restore', computer.path('one.tar'), '--server', 'second');
  expect(await (await signIn(cloud.at('second').server)).ok('GET', '/api/boards')).toMatchObject([{ name: 'Alpha' }]);
});

it('suggests a name that is not of another server', async () => {
  computer.terminal.will(['Name of the server', '']);
  await cli('install');
  computer.terminal.will(['A name for it', ''], ['OPERATOR_KEY', KEY]);
  await cli('connect', own.address);
  expect((await computer.home.servers()).map(({ name }) => name).sort()).toEqual(['pocket-kanban', 'pocket-kanban-docker']);
  await expect(cli('connect', own.address, '--server', 'pocket-kanban')).rejects.toThrow('already has a server called');
});

it('gives advice that is good for Docker', async () => {
  await connect();
  await Person.signUp(own.server);
  await cli('backup', computer.path('one.tar'));
  await expect(cli('restore', computer.path('one.tar'))).rejects.toMatchObject({ message: expect.stringContaining('already in use') });
  computer.context = { ...computer.context, releases: { latest: async () => ({ ...VERSION, version: '2.1.0' }) } as unknown as Releases };
  await cli('status');
  expect(computer.terminal.text).toContain('docker compose pull');
  expect(computer.terminal.text).not.toContain('pocket-kanban update');
});

it('does not try on it what only Cloudflare can do', async () => {
  await connect();
  // There is a newer version, and this program already has it.
  computer.context = { ...computer.context, releases: { latest: async () => VERSION } as unknown as Releases };
  for (const args of [['update'], ['storage'], ['domain', 'kanban.example.com']]) await expect(cli(...args)).rejects.toMatchObject({ message: expect.stringContaining('not on Cloudflare'), advice: expect.stringContaining('DOCKER.md') });
  expect(cloud.signIns).toEqual([]);
});

it('can only forget it', async () => {
  await connect();
  computer.terminal.will(['forget it', false]);
  await expect(cli('remove')).rejects.toThrow('Nothing has been changed');
  computer.terminal.will(['forget it', true]);
  await cli('remove');
  expect(await computer.home.servers()).toEqual([]);
});

it('sends the key only to a server of ours, over HTTPS, and keeps it only if it works', async () => {
  for (const address of ['http://kanban.example.com', 'kanban.example.com', `${own.address}/boards`, 'https://me:pw@kanban.example.com', 'ftp://localhost']) await expect(cli('connect', address)).rejects.toThrow('not the address of a server');
  own.before = () => new Response('Hello');
  await expect(cli('connect', own.address)).rejects.toThrow('not a server of Pocket Kanban');
  own.before = () => null;
  for (const wrong of ['short', 'x'.repeat(64)]) {
    computer.terminal.will(['A name for it', 'home'], ['OPERATOR_KEY', wrong]);
    await expect(cli('connect', own.address)).rejects.toThrow('not the OPERATOR_KEY');
  }
  await expect(cli('connect', own.address, '--server', 'Not Good')).rejects.toThrow('small letters');
  expect(await computer.home.servers()).toEqual([]);
});

it('does not take the name of another server', async () => {
  await connect();
  const other = await new Hosted(null).start();
  try {
    await expect(cli('connect', other.address, '--server', 'home')).rejects.toThrow('already has a server called');
  } finally {
    other.stop();
  }
  // The same one, with its new key.
  own.secrets.set('OPERATOR_KEY', 'n'.repeat(64));
  computer.terminal.will(['OPERATOR_KEY', 'n'.repeat(64)]);
  await cli('connect', own.address, '--server', 'home');
  expect(await computer.home.servers()).toMatchObject([{ operatorKey: 'n'.repeat(64) }]);
});
