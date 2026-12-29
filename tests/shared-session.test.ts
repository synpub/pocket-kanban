import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newOrg, type TestOrg } from '../server/tests/helpers';
import { fileOp } from '../src/board/files';
import { newId } from '../src/model/ids';
import type { Op } from '../src/model/schema';
import type { BoardState } from '../src/model/types';
import { collectBlobs, prepareFile, readBlob } from '../src/storage/blobs';
import { db } from '../src/storage/db';
import { countUnsent, dismissLost, forgetPerson, loadShared, queue, readLost, whoIsHere } from '../src/storage/shared';
import type { Lost } from '../src/sync/copies';
import { SharedSession, type SharedEvents } from '../src/sync/shared-session';
import type { Status } from '../src/sync/status';
import { knowServers, Network, QUICK, until } from './sync-world';

const DAY = 24 * 3_600_000;
let org: TestOrg;
const open: SharedSession[] = [];

interface Tab {
  readonly session: SharedSession;
  readonly network: Network;
  readonly seen: { state: BoardState | null; lost: Lost[]; over: string | null; steps: number; restored: number; statuses: Status[]; errors: unknown[] };
}

/** `server` tells apart the browsers of the same person. */
function tab(who: 'admin' | 'writer' | 'reader', server = '', network = new Network(org, org[who])): Tab {
  const seen: Tab['seen'] = { state: null, lost: [], over: null, steps: 0, restored: 0, statuses: [], errors: [] };
  const events: SharedEvents = {
    onChange: (state) => { seen.state = state; },
    onError: (error) => { seen.errors.push(error); },
    onStatus: (status) => { seen.statuses.push(status); },
    onLost: (lost) => { seen.lost.push(...lost); },
    onStepRefused: () => { seen.steps += 1; },
    onRestored: () => { seen.restored += 1; },
    onOver: (why, lost) => { seen.over = why; seen.lost.push(...lost); },
  };
  const session = new SharedSession({ server, user: org[`${who}Id`], board: org.alpha }, network, events, QUICK);
  open.push(session);
  return { session, network, seen };
}

const isSynced = ({ session }: Tab): boolean => ['synced', 'read-only'].includes(session.status.kind);
const synced = (...tabs: readonly Tab[]) => until(() => tabs.every(isSynced), 'the status');
const say = (one: Tab, ...ops: readonly Op[]) => one.session.change(() => ops);
const titleIn = ({ seen }: Tab): string | undefined => seen.state?.cards[card]?.title;
const rename = (one: Tab, title: string) => say(one, { t: 'card.set', id: card, title });

let col: string;
let card: string;
let admin: Tab;
beforeEach(async () => {
  org = await newOrg();
  [col, card] = [newId(), newId()];
  const database = await db();
  await Promise.all((['shared', 'outbox', 'lost', 'blobs', 'states'] as const).map((store) => database.clear(store)));
  await knowServers('admin', 'writer', 'reader', 'one', 'two');
  admin = tab('admin');
  await synced(admin);
  await say(admin, { t: 'col.add', id: col, name: 'To do', pos: 'a0' }, { t: 'card.add', id: card, col, pos: 'a0', title: 'First' });
  await synced(admin);
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((session) => session.close()));
  vi.restoreAllMocks();
});

describe('a shared board', () => {
  it('shows at once what is done here, and soon to the others', async () => {
    const writer = tab('writer');
    await synced(writer);
    expect(titleIn(writer)).toBe('First');
    await rename(writer, 'Changed');
    expect(titleIn(writer)).toBe('Changed');
    expect(writer.session.status).toEqual({ kind: 'sending', pending: 1 });
    await until(() => titleIn(admin) === 'Changed');
    await synced(writer);
    expect(writer.session.seq).toBe(admin.session.seq);
  });

  it('is here also without a connection, with what was done since', async () => {
    const before = tab('writer');
    await synced(before);
    before.network.goOffline();
    await until(() => before.session.status.kind === 'offline');
    await rename(before, 'Offline');
    await before.session.close();
    const network = new Network(org, org.writer);
    network.online = false;
    const after = tab('writer', '', network);
    await after.session.opened;
    expect(titleIn(after)).toBe('Offline');
    await until(() => after.session.status.kind === 'offline');
    expect(after.session.status).toEqual({ kind: 'offline', pending: 1 });
    network.online = true;
    after.session.refresh();
    await synced(after);
    await until(() => titleIn(admin) === 'Offline');
    await vi.waitFor(async () => expect(await countUnsent('', org.writerId)).toBe(0));
  });

  it('listens to the browser about the network', async () => {
    const page = new EventTarget();
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
    vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
    const writer = tab('writer');
    await synced(writer);
    writer.network.online = false;
    page.dispatchEvent(new Event('offline'));
    expect(writer.session.status).toEqual({ kind: 'offline', pending: 0 });
    writer.network.online = true;
    page.dispatchEvent(new Event('online'));
    await synced(writer, admin);
    await writer.session.close();
    vi.unstubAllGlobals();
  });

  it('refuses at once what is not valid, and saves nothing', async () => {
    expect(await say(admin, { t: 'card.set', id: newId(), title: 'Nowhere' })).toBe(false);
    expect(admin.seen.errors).toMatchObject([{ code: 'invalid-op' }]);
    expect(await admin.session.change(() => [])).toBe(true);
    expect(await rename(admin, 'First')).toBe(true);
    await vi.waitFor(async () => expect(await countUnsent('', org.adminId)).toBe(0));
  });

  it('refuses a change that would be too long to send', async () => {
    const ops = Array.from({ length: 600 }, (): Op => ({ t: 'card.add', id: newId(), col, pos: 'a1', title: 'Long', desc: 'x'.repeat(10_000) }));
    expect(await say(admin, ...ops)).toBe(false);
    expect(await say(admin, ...Array.from({ length: 1_200 }, (): Op => ({ t: 'card.add', id: newId(), col, pos: 'a1', title: 'Many' })))).toBe(false);
    expect(admin.seen.errors).toMatchObject([{ code: 'limit' }, { code: 'limit' }]);
  });

  it('is read-only for who can only read', async () => {
    const reader = tab('reader');
    await synced(reader);
    expect(reader.session.status).toEqual({ kind: 'read-only' });
    expect(reader.session.rights).toBe('read');
    expect(await rename(reader, 'No')).toBe(false);
  });

  it('finds out by itself that something is missing', async () => {
    const writer = tab('writer');
    await synced(writer);
    const { socket } = writer.network;
    const { onMessage } = socket!;
    socket!.onMessage = () => { socket!.onMessage = onMessage; };
    await rename(admin, 'Lost on the way');
    await synced(admin);
    await rename(admin, 'Arrived');
    await until(() => titleIn(writer) === 'Arrived');
    expect(writer.session.seq).toBe(admin.session.seq);
  });
});

describe('100 changes made in a week without a connection', () => {
  it('all arrive, once', async () => {
    const writer = tab('writer');
    await synced(writer);
    writer.network.goOffline();
    for (let n = 0; n < 100; n += 1) await say(writer, { t: 'comment.add', card, id: newId(), text: `Comment ${n}` });
    await rename(admin, 'Meanwhile');
    await synced(admin);
    await writer.session.close();
    org.server.now += 7 * DAY;
    org.server.world.restart(org.alpha);
    const network = new Network(org, org.writer);
    // The first time, the connection falls right after they are sent.
    network.filter = (text) => {
      if (text.includes('"t":"send"')) {
        network.filter = (each) => each;
        setTimeout(() => network.drop(), 5);
      }
      return text;
    };
    const back = tab('writer', '', network);
    await synced(back);
    await until(() => admin.seen.state!.cards[card]!.comments.length === 100);
    expect(back.seen.state!.cards[card]!.comments.map(({ text }) => text)).toEqual(Array.from({ length: 100 }, (_, n) => `Comment ${n}`));
    expect(titleIn(back)).toBe('Meanwhile');
    expect(back.seen.lost).toEqual([]);
  });
});

describe('a change that the server refuses', () => {
  it('is not lost: it stays until the person has seen it', async () => {
    const writer = tab('writer');
    await synced(writer);
    writer.network.goOffline();
    await until(() => writer.session.status.kind === 'offline');
    await say(writer, { t: 'comment.add', card, id: newId(), text: 'An important text' });
    await say(admin, { t: 'card.archive', id: card }, { t: 'card.purge', id: card });
    await synced(admin);
    writer.network.online = true;
    await until(() => writer.seen.lost.length);
    expect(writer.seen.lost).toMatchObject([{ name: 'Alpha', refused: [{ n: 0 }], batch: { ops: [{ text: 'An important text' }] } }]);
    const place = { server: '', user: org.writerId, board: org.alpha };
    const lost = await readLost(place);
    expect(lost).toHaveLength(1);
    await dismissLost(lost.map(({ n }) => n));
    expect(await readLost(place)).toEqual([]);
  });

  it('is refused also if the answer does not arrive the first time', async () => {
    const writer = tab('writer');
    await synced(writer);
    writer.network.goOffline();
    await until(() => writer.session.status.kind === 'offline');
    await say(writer, { t: 'comment.add', card, id: newId(), text: 'An important text' });
    await say(admin, { t: 'card.archive', id: card }, { t: 'card.purge', id: card });
    await synced(admin);
    let sent = 0;
    writer.network.filter = (text) => {
      if (text.includes('"t":"send"') && (sent += 1) === 1) {
        const { socket } = writer.network;
        socket!.onMessage = null;
        setTimeout(() => socket!.close(1006), 5);
      }
      return text;
    };
    writer.network.online = true;
    await until(() => writer.seen.lost.length);
    expect(sent).toBe(2);
    expect(writer.seen.lost).toMatchObject([{ refused: [{ n: 0 }] }]);
  });
});

describe('undo and redo', () => {
  it('work on what is confirmed, and on what is not', async () => {
    const writer = tab('writer');
    await synced(writer);
    expect(writer.session.can).toEqual({ undo: false, redo: false });
    await rename(writer, 'Mine');
    expect(await writer.session.step('undo')).toMatchObject({ outcome: 'done', action: [{ op: { title: 'Mine' } }] });
    expect(titleIn(writer)).toBe('First');
    await synced(writer);
    expect(titleIn(admin)).toBe('First');
    expect(await writer.session.step('redo')).toMatchObject({ outcome: 'done', board: { canUndo: true, canRedo: false } });
    await until(() => titleIn(admin) === 'Mine');
    expect(await writer.session.step('redo')).toMatchObject({ outcome: 'nothing' });
    expect(await writer.session.step('undo', 'another')).toMatchObject({ outcome: 'later' });
  });

  it('say so when somebody has changed the same thing, and then go on to the one before', async () => {
    const writer = tab('writer');
    await synced(writer);
    await say(writer, { t: 'comment.add', card, id: newId(), text: 'Hello' });
    await rename(writer, 'Mine');
    await synced(writer);
    await rename(admin, 'Theirs');
    await until(() => titleIn(writer) === 'Theirs');
    expect(await writer.session.step('undo')).toMatchObject({ outcome: 'changed' });
    await synced(writer);
    expect(writer.seen.steps).toBe(0);
    expect(await writer.session.step('undo')).toMatchObject({ outcome: 'done', action: [{ op: { t: 'comment.add' } }] });
    await synced(writer);
    expect(admin.seen.state!.cards[card]).toMatchObject({ title: 'Theirs', comments: [] });
  });

  it('say so also when it is the server that finds out', async () => {
    const writer = tab('writer');
    await synced(writer);
    await rename(writer, 'Mine');
    await synced(writer);
    writer.network.goOffline();
    await until(() => writer.session.status.kind === 'offline');
    await rename(admin, 'Theirs');
    await synced(admin);
    expect(await writer.session.step('undo')).toMatchObject({ outcome: 'done' });
    writer.network.online = true;
    await synced(writer);
    expect(writer.seen.steps).toBe(1);
    expect(titleIn(writer)).toBe('Theirs');
    expect(writer.seen.lost).toEqual([]);
  });

  it('work from another browser', async () => {
    const [one, two] = [tab('writer', 'one'), tab('writer', 'two')];
    await synced(one, two);
    await rename(one, 'Mine');
    await until(() => titleIn(two) === 'Mine');
    expect(await two.session.step('undo')).toMatchObject({ outcome: 'done' });
    await until(() => titleIn(one) === 'First' && one.session.can.redo);
  });
});

describe('the saves of the same text', () => {
  it('are one action also for who was away while they were made', async () => {
    const [here, away] = [tab('writer', 'one'), tab('writer', 'two')];
    await synced(here, away);
    await say(here, { t: 'card.set', id: card, desc: 'O' });
    await until(() => away.seen.state!.cards[card]!.desc === 'O');
    away.network.goOffline();
    for (const desc of ['On', 'One']) {
      await say(here, { t: 'card.set', id: card, desc });
      await synced(here);
    }
    await until(() => away.session.status.kind === 'offline');
    away.network.online = true;
    await until(() => away.seen.state!.cards[card]!.desc === 'One');
    expect(await away.session.step('undo')).toMatchObject({ outcome: 'done' });
    expect(away.seen.state!.cards[card]!.desc).toBe('');
  });
});

describe('more tabs on the same board', () => {
  it('use one connection, and see the same things', async () => {
    const [one, two] = [tab('writer'), tab('writer')];
    await synced(one, two);
    expect([one, two].filter(({ network }) => network.socket)).toHaveLength(1);
    await rename(two, 'From two');
    await until(() => titleIn(one) === 'From two' && titleIn(admin) === 'From two');
    await rename(one, 'From one');
    await until(() => titleIn(two) === 'From one');
    await rename(admin, 'From outside');
    await until(() => titleIn(one) === 'From outside' && titleIn(two) === 'From outside');
    await synced(one, two);
    expect(two.session.seq).toBe(admin.session.seq);
    expect(two.session.can).toEqual(one.session.can);
  });

  it('go on when the one with the connection closes', async () => {
    const [one, two] = [tab('writer'), tab('writer')];
    await synced(one, two);
    const [first, second] = one.network.socket ? [one, two] : [two, one];
    await rename(first, 'Right before closing');
    await first.session.close();
    await until(() => second.network.socket);
    await rename(second, 'After');
    await until(() => titleIn(admin) === 'After');
    await synced(second);
    await vi.waitFor(async () => expect(await countUnsent('', org.writerId)).toBe(0));
    expect(second.session.seq).toBe(admin.session.seq);
  });

  it('write what was refused, if the one with the connection closes before doing it', async () => {
    const [one, two] = [tab('writer'), tab('writer')];
    await synced(one, two);
    const [first, second] = one.network.socket ? [one, two] : [two, one];
    first.network.goOffline();
    second.network.online = false;
    await until(() => first.session.status.kind === 'offline');
    await say(second, { t: 'comment.add', card, id: newId(), text: 'An important text' });
    await say(admin, { t: 'card.archive', id: card }, { t: 'card.purge', id: card });
    await synced(admin);
    const place = { server: '', user: org.writerId, board: org.alpha };
    // From here on the first one hears the answer, but can no longer write.
    let broken = true;
    const { transaction } = IDBDatabase.prototype;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function open(this: IDBDatabase, ...args) {
      if (broken && args[1] === 'readwrite' && [...args[0]].includes('shared')) throw new Error('No space');
      return transaction.apply(this, args);
    });
    first.network.online = true;
    await until(() => first.seen.errors.length && first.seen.lost.length);
    expect(await readLost(place)).toEqual([]);
    await first.session.close();
    broken = false;
    second.network.online = true;
    await vi.waitFor(async () => expect(await readLost(place)).toMatchObject([{ batch: { ops: [{ text: 'An important text' }] }, refused: [{ n: 0 }] }]));
    expect(await countUnsent('', org.writerId)).toBe(0);
  });

  it('are told what the server has refused, all of them', async () => {
    const [one, two] = [tab('writer'), tab('writer')];
    await synced(one, two);
    for (const { network } of [one, two]) network.goOffline();
    await until(() => one.session.status.kind === 'offline' && two.session.status.kind === 'offline');
    await say(two, { t: 'comment.add', card, id: newId(), text: 'Too late' });
    await say(admin, { t: 'card.archive', id: card }, { t: 'card.purge', id: card });
    await synced(admin);
    for (const { network } of [one, two]) network.online = true;
    await until(() => one.seen.lost.length === 1 && two.seen.lost.length === 1);
  });

  it('hear that all has been sent only when what was refused is written down', async () => {
    const leader = tab('writer');
    await synced(leader);
    const other = tab('writer');
    await synced(leader, other);
    leader.network.goOffline();
    await until(() => other.session.status.kind === 'offline');
    await say(other, { t: 'comment.add', card, id: newId(), text: 'Too late' });
    await say(admin, { t: 'card.archive', id: card }, { t: 'card.purge', id: card });
    await synced(admin);
    let found: ReturnType<typeof readLost> | null = null;
    other.seen.statuses.push = (status) => {
      if (status.kind === 'synced') found ??= readLost({ server: '', user: org.writerId, board: org.alpha });
      return 0;
    };
    leader.network.online = true;
    await until(() => found !== null);
    expect(await found).toHaveLength(1);
  });
});

describe('a file', () => {
  const add = async (one: Tab, text: string) => {
    const prepared = await prepareFile(new Blob([text]));
    await one.session.change(() => [fileOp(card, { name: 'notes.txt', type: 'text/plain' }, prepared)], [prepared]);
    return prepared.sha;
  };

  it('is sent before its change, and read by the others', async () => {
    const writer = tab('writer');
    await synced(writer);
    const sha = await add(writer, 'The content');
    await until(() => admin.seen.state!.cards[card]!.files.length === 1);
    expect(await (await admin.session.file(sha))!.text()).toBe('The content');
    expect(await admin.session.file('b'.repeat(64))).toBeNull();
    expect(writer.network.uploads).toBe(1);
  });

  it('that this computer has for another board is asked to the server all the same: it must not know', async () => {
    const { sha, blob } = await prepareFile(new Blob(['Mine']));
    await queue({ server: '', user: org.adminId, board: org.beta }, { batch: { id: newId(), kind: 'do', ops: [fileOp(card, { name: 'mine.txt', type: 'text/plain' }, { sha, size: 4 })] }, at: 1 }, [{ sha, size: 4, blob }]);
    expect(await readBlob(sha)).not.toBeNull();
    expect(await admin.session.file(sha)).toBeNull();
  });

  it('added without a connection stays here until it is sent', async () => {
    const writer = tab('writer');
    await synced(writer);
    writer.network.goOffline();
    const sha = await add(writer, 'Offline');
    await collectBlobs();
    expect(await readBlob(sha)).not.toBeNull();
    writer.network.online = true;
    await synced(writer);
    await until(() => admin.seen.state!.cards[card]!.files.length === 1);
    await writer.session.close();
    await collectBlobs();
    expect(await readBlob(sha)).toBeNull();
  });

  it('is sent again if it was sent long ago', async () => {
    const writer = tab('writer');
    await synced(writer);
    await add(writer, 'Twice');
    await synced(writer);
    await add(writer, 'Twice');
    await synced(writer);
    expect(writer.network.uploads).toBe(1);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + DAY);
    await add(writer, 'Twice');
    await until(() => admin.seen.state!.cards[card]!.files.length === 3);
    expect(writer.network.uploads).toBe(2);
  });

  it('that no longer fits is kept here, with the reason', async () => {
    org.server.db.all("INSERT INTO file_space (object, bytes, here) VALUES ('x', ?1, ?1)", 3 * 1024 ** 3);
    const writer = tab('writer');
    await synced(writer);
    const sha = await add(writer, 'No room');
    await until(() => writer.seen.lost.length);
    expect(writer.seen.lost).toMatchObject([{ why: 'files-full', refused: [{ why: 'no-content' }] }]);
    await collectBlobs();
    expect(await readBlob(sha)).not.toBeNull();
    await dismissLost(writer.seen.lost.map(({ n }) => n));
    expect(await readBlob(sha)).toBeNull();
  });
});

describe('when access ends', () => {
  it('a session that ends hides everything, and keeps it for the same person', async () => {
    const writer = tab('writer');
    await synced(writer);
    writer.network.filter = (text) => (text.includes('"t":"send"') ? null : text);
    await rename(writer, 'Never sent');
    await org.writer.ok('POST', '/api/sign-out');
    await until(() => writer.seen.over);
    expect(writer.seen.over).toBe('signed-out');
    expect(writer.session.state).toBeNull();
    expect(await whoIsHere('')).toContain(org.writerId);
    expect(await countUnsent('', org.writerId)).toBe(1);
    const { copy } = await loadShared({ server: '', user: org.writerId, board: org.alpha });
    expect(copy).not.toBeNull();
    await forgetPerson('', org.writerId);
    expect(await whoIsHere('')).not.toContain(org.writerId);
    expect(await countUnsent('', org.writerId)).toBe(0);
  });

  it('a board taken away is deleted from here, and what was not sent is shown', async () => {
    const [one, two] = [tab('writer'), tab('writer')];
    await synced(one, two);
    for (const { network } of [one, two]) network.filter = (text) => (text.includes('"t":"send"') ? null : text);
    await rename(one, 'Never sent');
    await org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${org.writerId}`, { rights: null });
    await until(() => one.seen.over && two.seen.over);
    expect([...one.seen.lost, ...two.seen.lost]).toMatchObject([{ why: 'ended', name: 'Alpha', batch: { ops: [{ title: 'Never sent' }] } }]);
    expect((await loadShared({ server: '', user: org.writerId, board: org.alpha })).copy).toBeNull();
  });

  it('with the rights reduced, what was not sent is shown', async () => {
    const writer = tab('writer');
    await synced(writer);
    writer.network.goOffline();
    await rename(writer, 'Never sent');
    await org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${org.writerId}`, { rights: 'read' });
    writer.network.online = true;
    await until(() => writer.seen.lost.length);
    expect(writer.seen.lost).toMatchObject([{ why: 'read-only' }]);
    await synced(writer);
    expect(writer.session.status).toEqual({ kind: 'read-only' });
    expect(titleIn(writer)).toBe('First');
  });
});

describe('when the server', () => {
  it('has been restored from a backup, its state counts, and the person is told', async () => {
    const writer = tab('writer');
    await synced(writer);
    const { db: board } = org.server.world.home(org.alpha);
    const tables = ['log', 'blocks', 'card_log', 'steps'];
    const backup = tables.map((table) => board.all<Record<string, string | number>>(`SELECT * FROM ${table}`));
    await rename(writer, 'After the backup');
    await synced(writer);
    for (const { network } of [writer, admin]) network.goOffline();
    await until(() => writer.session.status.kind === 'offline');
    await say(writer, { t: 'comment.add', card, id: newId(), text: 'Pending' });
    tables.forEach((table, n) => {
      board.all(`DELETE FROM ${table}`);
      backup[n]!.forEach((row) => board.all(`INSERT INTO ${table} (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`, ...Object.values(row)));
    });
    board.all("UPDATE meta SET value = 'another' WHERE key = 'generation'");
    org.server.world.restart(org.alpha);
    writer.network.online = true;
    await synced(writer);
    expect(writer.seen.restored).toBe(1);
    expect(writer.seen.state!.cards[card]).toMatchObject({ title: 'First', comments: [{ text: 'Pending' }] });
  });

  it('has no space, changes wait', async () => {
    const writer = tab('writer');
    await synced(writer);
    org.server.world.space = { ...org.server.world.space, bytes: 1 };
    org.server.world.restart(org.alpha);
    await rename(writer, 'Waiting');
    await until(() => writer.session.status.kind === 'full');
    expect(writer.session.status).toEqual({ kind: 'full', pending: 1 });
    org.server.world.space = { ...org.server.world.space, bytes: 1e9 };
    org.server.world.restart(org.alpha);
    await until(() => titleIn(admin) === 'Waiting');
    await synced(writer);
  });

  it('has no space, what comes later does not go before, and only what makes space can', async () => {
    const [writer, old] = [tab('writer'), newId()];
    await synced(writer);
    await say(admin, { t: 'card.add', id: old, col, pos: 'a5', title: 'Old' }, { t: 'card.archive', id: old });
    await until(() => writer.seen.state!.cards[old]);
    const { world } = org.server;
    world.space = { ...world.space, bytes: 1 };
    world.restart(org.alpha);
    const later = newId();
    await say(writer, { t: 'card.add', id: later, col, pos: 'a6', title: 'New' });
    await until(() => writer.session.status.kind === 'full');
    // There is space again, but this change needs the one before.
    world.space = { ...world.space, bytes: 1e9 };
    world.restart(org.alpha);
    await say(writer, { t: 'card.set', id: later, title: 'Newer' });
    await until(() => admin.seen.state!.cards[later]?.title === 'Newer');
    expect(writer.seen.lost).toEqual([]);

    world.space = { ...world.space, bytes: 1 };
    world.restart(org.alpha);
    await rename(writer, 'Waiting');
    await until(() => writer.session.status.kind === 'full');
    world.space = { ...world.space, characters: 1 };
    await say(writer, { t: 'card.archive', id: later });
    await say(writer, { t: 'card.purge', id: later });
    await say(writer, { t: 'card.purge', id: old });
    await until(() => !admin.seen.state!.cards[old]);
    // Archiving is possible too, or nobody could free a board with nothing archived.
    await until(() => !admin.seen.state!.cards[later]);
    expect(titleIn(admin)).not.toBe('Waiting');
    world.space = { ...world.space, bytes: 1e9 };
    world.space = { ...world.space, characters: 1e9 };
    world.restart(org.alpha);
    await synced(writer);
    await until(() => titleIn(admin) === 'Waiting' && !admin.seen.state!.cards[later]);
    expect(writer.seen.lost).toEqual([]);
  });

  it('speaks another protocol, the board is read-only and the changes stay', async () => {
    const network = new Network(org, org.writer);
    const writer = tab('writer', '', network);
    await synced(writer);
    network.filter = (text) => { network.socket!.onMessage?.('{"t":"new"}'); return text; };
    await rename(writer, 'Waiting');
    await until(() => writer.session.status.kind === 'outdated');
    expect(await rename(writer, 'More')).toBe(false);
    expect(writer.seen.errors).toMatchObject([{ code: 'outdated' }]);
    expect(await countUnsent('', org.writerId)).toBe(1);
  });
});

it('the history is read from the server, a page at a time', async () => {
  for (let n = 0; n < 3; n += 1) await say(admin, { t: 'comment.add', card, id: newId(), text: `Comment ${n}` });
  await synced(admin);
  const page = await admin.session.history(null, 2);
  expect(page.actions.map(({ entries }) => entries[0]!.op)).toMatchObject([{ text: 'Comment 2' }, { text: 'Comment 1' }]);
  const rest = await admin.session.history(page.next, 50, card);
  expect(rest).toMatchObject({ next: null, actions: [{ entries: [{ op: { text: 'Comment 0' } }] }, { entries: [{ op: { t: 'card.add' } }] }] });
});
