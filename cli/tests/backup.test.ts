import { execFileSync } from 'node:child_process';
import { readFile as read, stat, writeFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openBoard } from '../../server/tests/helpers';
import { nextDay } from '../client';
import { Backup } from '../backup/read';
import { rowsToWrite } from '../backup/restore';
import { run } from '../commands';
import { ACCOUNT, Computer, FakeCloud, OTHER } from './fakes';
import { historyOf, Person, readFile, signIn } from './boards';

let cloud: FakeCloud;
let computer: Computer;
let anna: Person;
let sha: string;
let file: string;
const cli = (...args: string[]): Promise<void> => run(computer.context, args);

beforeEach(async () => {
  cloud = new FakeCloud();
  cloud.names.set(OTHER.id, 'other');
  computer = await new Computer(cloud).start();
  computer.terminal.will(['Name of the server', '']);
  await cli('install');
  anna = await Person.signUp(cloud.at('pocket-kanban').server);
  sha = await anna.addFile(await anna.addCard('One'));
  for (let n = 0; n < 5; n += 1) await anna.addCard(`Card ${n}`);
  file = computer.path('backup.tar');
});
afterEach(async () => { cloud.stop(); await computer.stop(); });

/** On another account, as who changes it would do. */
async function moveAway(): Promise<void> {
  cloud.signedIn = cloud.next = [OTHER];
  computer.terminal.will(['Install another one', true], ['Name of the server', 'second']);
  await cli('install');
}
const second = () => cloud.at('second', OTHER);
const restore = async (...answers: readonly (readonly [string, string | boolean])[]): Promise<void> => {
  computer.terminal.will(['Restore it on', true], ...answers);
  await cli('restore', file, '--server', 'second');
};

describe('backup', () => {
  it('is one file, that any program can open, and only this person can read', async () => {
    await cli('backup', file);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const names = execFileSync('tar', ['-tf', file], { encoding: 'utf8' }).trim().split('\n');
    expect(names).toEqual(['backup.json', `boards/${anna.board}/log/000001.jsonl`, `files/${sha}`, `boards/${anna.board}/changes.jsonl`, `boards/${anna.board}/board.jsonl`, 'org.json', 'index.json']);
    expect(execFileSync('tar', ['-xOf', file, `files/${sha}`], { maxBuffer: 1e7 }).length).toBe(300_000);
    expect(computer.terminal.text).toContain('1 board, 1 person, 1 attachment');
    expect(computer.terminal.text).toContain('Keep this file safe');
    await expect(cli('backup', file)).rejects.toThrow('already exists');
  });

  it('contains neither the keys of this computer nor the sessions', async () => {
    await cli('backup', file);
    const text = await read(file, 'latin1');
    expect(text).not.toContain((await computer.home.servers())[0]!.operatorKey);
    expect(text).not.toContain(anna.browser.cookie!.split('=')[1]!);
  });

  it('refuses what a server should not say', async () => {
    cloud.at('pocket-kanban').before = async ({ url }) => {
      if (!url.endsWith('/backup/org')) return null;
      const id = '../../../somewhere/else';
      return Response.json({ boards: [{ id }], users: [], access: [] });
    };
    await expect(cli('backup', file)).rejects.toThrow('does not understand');
    await expect(stat(file)).rejects.toThrow();
  });

  it('leaves nothing behind when it fails', async () => {
    cloud.at('pocket-kanban').before = ({ url }) => (url.includes('/files/') ? Response.json({ error: { code: 'failed' } }, { status: 500 }) : null);
    await expect(cli('backup', file)).rejects.toThrow('error');
    await expect(stat(file)).rejects.toThrow();
    await expect(stat(`${file}.partial`)).rejects.toThrow();
  });

  it.each([
    ['arrives different', () => new Response('something else')],
    ['is no longer in the storage', () => Response.json({ error: { code: 'unavailable' } }, { status: 503 })],
    ['is no longer known', () => Response.json({ error: { code: 'not-found' } }, { status: 404 })],
  ])('says which attachment %s, and can save all the rest', async (_, answer) => {
    const other = await anna.addFile(await anna.addCard('Two'));
    cloud.at('pocket-kanban').before = ({ url }) => (url.includes(`/files/${sha}`) ? answer() : null);
    computer.terminal.will(['Save all the rest', false], ['Save all the rest', true]);
    await expect(cli('backup', file)).rejects.toThrow('Nothing has been saved');
    await expect(stat(file)).rejects.toThrow();
    await cli('backup', file);
    expect(computer.terminal.text).toContain('notes.txt, on "One" (Alpha)');
    await moveAway();
    await restore();
    const { server } = second();
    const browser = await signIn(server);
    expect(await historyOf(browser, anna.board)).toEqual(await historyOf(anna.browser, anna.board));
    expect(await readFile(server, browser, anna.board, other)).toBe(other);
    expect(await readFile(server, browser, anna.board, sha)).not.toBe(sha);
    // The restored server can be saved too.
    computer.terminal.will(['Save all the rest', true]);
    await cli('backup', computer.path('again.tar'), '--server', 'second');
  });

  it('does not call lost what is in a storage that does not answer now', async () => {
    cloud.at('pocket-kanban').before = ({ url }) => (/\/files\/|storage\/try/.test(url) ? Response.json({ error: { code: 'unavailable' } }, { status: 503 }) : null);
    await expect(cli('backup', file)).rejects.toThrow('storage of the attachments does not answer');
  });

  it('goes on without a board that is deleted meanwhile', async () => {
    const { id } = await anna.browser.ok('POST', '/api/boards', { name: 'Beta', description: '' }) as { id: string };
    let isDone = false;
    cloud.at('pocket-kanban').before = async ({ url }) => {
      if (!isDone && url.includes(`/boards/${id}/log`)) { isDone = true; await anna.browser.ok('DELETE', `/api/boards/${id}`, { name: 'Beta' }); }
      return null;
    };
    await cli('backup', file);
    expect(computer.terminal.text).toContain('Saved: 1 board,');
  });

  it('has nothing to save on a new server', async () => {
    await moveAway();
    await expect(cli('backup', file, '--server', 'second')).rejects.toThrow('nothing to save');
  });
});

describe('restore', () => {
  it('gives back everything, on another account (criterion 8)', async () => {
    await cli('backup', file);
    const [history, before] = [await historyOf(anna.browser, anna.board), await openBoard({ server: anna.server }, anna.browser, anna.board)];
    await moveAway();
    await restore();
    const { server } = second();
    const browser = await signIn(server);
    expect(JSON.stringify(history)).toContain('Card 4');
    expect(await historyOf(browser, anna.board)).toEqual(history);
    expect(await readFile(server, browser, anna.board, sha)).toBe(sha);
    const after = await openBoard({ server }, browser, anna.board);
    const pieces = (messages: readonly { t: string }[]) => messages.filter(({ t }) => t === 'part');
    expect(pieces(after.take())).toEqual(pieces(before.take()));
    expect(computer.terminal.text).toContain('same password as before');
    // It is a server as any other: it goes on, and can be saved again.
    await cli('backup', computer.path('again.tar'), '--server', 'second');
  });

  it('gives back also an attachment with nothing in it', async () => {
    const empty = await anna.addFile(await anna.addCard('Nothing'), Buffer.alloc(0));
    await cli('backup', file);
    await moveAway();
    await restore();
    const { server } = second();
    expect(await readFile(server, await signIn(server), anna.board, empty)).toBe(empty);
  });

  it('keeps what happens while it is being saved', async () => {
    let done = false;
    cloud.at('pocket-kanban').before = async ({ url }) => {
      // After the log has been read, and before the rest of the board.
      if (!done && url.includes('?since=')) { done = true; await anna.addCard('Meanwhile'); }
      return null;
    };
    await cli('backup', file);
    const history = await historyOf(anna.browser, anna.board);
    await moveAway();
    await restore();
    expect(await historyOf(await signIn(second().server), anna.board)).toEqual(history);
  });

  it('goes on from where it was', async () => {
    const other = await anna.addFile(await anna.addCard('Two'));
    await cli('backup', file);
    await moveAway();
    const sent: string[] = [];
    let isBroken = true;
    second().before = ({ method, url }) => {
      if (method !== 'GET') sent.push(`${method} ${new URL(url).pathname}`);
      return isBroken && /\/log\?/.test(url) ? new Response(null, { status: 429 }) : null;
    };
    await expect(restore()).rejects.toMatchObject({ message: expect.stringContaining('for today'), advice: expect.stringContaining('same command again') });
    expect(sent.filter((what) => what.includes('/files/')).length).toBe(2);
    await expect(signIn(second().server)).rejects.toThrow();
    [isBroken, sent.length] = [false, 0];
    await restore();
    expect(sent.some((what) => what.includes('/files/'))).toBe(false);
    expect(await readFile(second().server, await signIn(second().server), anna.board, other)).toBe(other);
  });

  it('does not repeat a page that has arrived, when only the answer was lost', async () => {
    await cli('backup', file);
    const history = await historyOf(anna.browser, anna.board);
    await moveAway();
    let isLost = false;
    const { server } = second();
    second().before = async (request) => {
      if (isLost || request.method !== 'POST' || !request.url.includes('/log?')) return null;
      isLost = true;
      const headers = new Headers(request.headers);
      headers.set('authorization', 'Bearer the-key-of-the-operator');
      expect((await server.serve(new Request(request, { headers }))).status).toBe(200);
      return new Response(null, { status: 599 });
    };
    await restore();
    expect(isLost).toBe(true);
    expect(await historyOf(await signIn(server), anna.board)).toEqual(history);
  });

  it('is complete also when the last answer was lost', async () => {
    await cli('backup', file);
    await moveAway();
    const { server } = second();
    second().before = async (request) => {
      if (request.method !== 'PUT' || !request.url.includes('/restore/org')) return null;
      const headers = new Headers(request.headers);
      headers.set('authorization', 'Bearer the-key-of-the-operator');
      expect((await server.serve(new Request(request, { headers }))).status).toBe(200);
      return new Response(null, { status: 599 });
    };
    await restore();
    expect(computer.terminal.text).toContain('Done: people can sign in');
    await expect(cli('restore', file, '--server', 'second')).rejects.toMatchObject({ advice: expect.stringContaining('it is complete') });
  });

  it('does not mix two backups', async () => {
    await cli('backup', file);
    const other = computer.path('other.tar');
    await cli('backup', other);
    await moveAway();
    second().before = ({ url }) => (url.includes('/restore/org') ? new Response(null, { status: 429 }) : null);
    await expect(restore()).rejects.toThrow('for today');
    second().before = () => null;
    computer.terminal.will(['Restore it on', true]);
    await expect(cli('restore', other, '--server', 'second')).rejects.toThrow('part of another backup');
  });

  it('never touches a server in use, nor believes a damaged file', async () => {
    await cli('backup', file);
    await expect(cli('restore', file)).rejects.toThrow('already in use');
    const good = await read(file);
    const damaged = [good.subarray(0, good.length - 2_000), Buffer.concat([good.subarray(0, 200_000), Buffer.from([good[200_000]! ^ 1]), good.subarray(200_001)]), Buffer.from('hello'), Buffer.alloc(2_000)];
    for (const content of damaged) {
      await writeFile(file, content);
      await expect(cli('restore', file)).rejects.toThrow('damaged');
    }
    await expect(cli('restore', computer.path('nothing'))).rejects.toThrow('cannot be read');
    await expect(cli('restore')).rejects.toThrow('Which backup');
  });

  it('refuses a backup from the future', async () => {
    await cli('backup', file);
    const text = (await read(file)).toString('latin1');
    // Same length, so the archive is still good; the sums are checked after the format.
    await writeFile(file, Buffer.from(text.replace('"format":1', '"format":9'), 'latin1'));
    await expect(cli('restore', file)).rejects.toThrow('newer version');
  });

  it('knows how long it will take', () => {
    const org = { users: [], boards: [], access: [] };
    expect(rowsToWrite({ attachments: { count: 20_000, bytes: 0 }, size: 2_000_000_000, pages: 100, org } as never)).toBeGreaterThan(200_000);
    expect(nextDay(Date.UTC(2027, 0, 1, 23, 59)).toISOString()).toBe('2027-01-02T00:00:00.000Z');
  });

  it('puts what changed later in its place', async () => {
    await anna.send({ t: 'col.set', id: anna.column, name: 'Doing' });
    await cli('backup', file);
    const backup = await Backup.open(file);
    const pages: string[] = [];
    for await (const page of backup.log(anna.board, 0)) pages.push(page);
    const rows = pages.join('').trim().split('\n').length;
    const half: string[] = [];
    for await (const page of backup.log(anna.board, 4)) half.push(page);
    expect(half.join('').trim().split('\n').length).toBeLessThan(rows);
    await backup.close();
  });
});

describe('remove', () => {
  it('asks for the name, and offers a backup', async () => {
    computer.terminal.will(['Make a backup first', false], ['type its name', 'other']);
    await expect(cli('remove')).rejects.toThrow('nothing has been deleted');
    expect(cloud.at('pocket-kanban')).toBeDefined();
    computer.terminal.will(['Make a backup first', false], ['type its name', 'pocket-kanban']);
    await cli('remove');
    expect(cloud.hosted.size).toBe(0);
    expect(await computer.home.servers()).toEqual([]);
    await expect(cli('remove')).rejects.toThrow('does not know');
  });

  it('forgets one that is no longer there', async () => {
    await cloud.remove(ACCOUNT, 'pocket-kanban');
    await cli('remove');
    expect(await computer.home.servers()).toEqual([]);
  });

  it('says when nothing could be saved, and where the attachments are left', async () => {
    const hosted = cloud.at('pocket-kanban');
    hosted.setup = { settings: { ...hosted.setup.settings, FILES_PLACE: 's3-123' }, bucket: 'files' };
    hosted.before = () => new Response(null, { status: 599 });
    computer.terminal.will(['type its name', 'pocket-kanban']);
    await cli('remove');
    expect(computer.terminal.text).toContain('The server does not answer');
    expect(computer.terminal.text).toContain('cannot be saved');
    expect(computer.terminal.text).toContain('delete the bucket "files"');
    expect(computer.terminal.text).toContain('external storage are still there');
  });
});
