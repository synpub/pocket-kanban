import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newOrg, type TestOrg } from '../server/tests/helpers';
import { newId } from '../src/model/ids';
import type { BoardState } from '../src/model/types';
import type { Lost } from '../src/sync/copies';
import { db } from '../src/storage/db';
import { boardsHere, countUnsent } from '../src/storage/shared';
import { SharedBoards } from '../src/sync/shared-boards';
import { knowServers, Network, QUICK, until } from './sync-world';

let org: TestOrg;
const open: SharedBoards[] = [];
interface Page {
  readonly boards: SharedBoards;
  readonly networks: Map<string, Network>;
  readonly seen: { states: BoardState[]; over: unknown[]; gone: (readonly [string, readonly Lost[]])[]; lost: Lost[]; confirmed: number };
}

function page(who: 'admin' | 'writer' | 'reader', server: string = who, net: { online: boolean; save?: number } = { online: true }): Page {
  const seen: Page['seen'] = { states: [], over: [], gone: [], lost: [], confirmed: 0 };
  const networks = new Map<string, Network>();
  const boards = new SharedBoards({
    server, user: org[`${who}Id`], delays: { ...QUICK, save: net.save ?? QUICK.save },
    remote: (board) => {
      const network = new Network(org, org[who], board);
      network.online = net.online;
      networks.set(board, network);
      return network;
    },
  }, {
    onChange: (state) => { seen.states.push(state); }, onError: () => {}, onStatus: () => {}, onLost: (lost) => { seen.lost.push(...lost); }, onStepRefused: () => {}, onRestored: () => {},
    onConfirmed: () => { seen.confirmed += 1; },
    onGoneElsewhere: (...args) => { seen.gone.push(args); },
    onOver: (...args) => { seen.over.push(args); },
  });
  open.push(boards);
  return { boards, networks, seen };
}
const addColumn = ({ boards }: Page, name: string) => boards.change(() => [{ t: 'col.add', id: newId(), name, pos: 'a0' }]);
const synced = ({ boards }: Page) => until(() => ['synced', 'read-only'].includes(boards.status.kind), 'the status');

beforeEach(async () => {
  org = await newOrg();
  const database = await db();
  await Promise.all((['shared', 'outbox', 'lost', 'blobs'] as const).map((store) => database.clear(store)));
  await knowServers('admin', 'writer', 'reader', 'one', 'two');
});
afterEach(async () => { await Promise.all(open.splice(0).map((boards) => boards.close())); });

describe('the shared boards of a person', () => {
  it('are opened one at a time, and the one before no longer says anything', async () => {
    const admin = page('admin');
    expect(admin.boards).toMatchObject({ me: org.adminId, state: null, readOnly: false, can: { undo: false, redo: false }, status: { kind: 'connecting' } });
    expect(await addColumn(admin, 'Nowhere')).toBe(false);
    expect(await admin.boards.step('undo')).toBeNull();
    expect(await admin.boards.file('a'.repeat(64))).toBeNull();
    await admin.boards.open(org.alpha);
    expect(await admin.boards.arrived).toBe(true);
    expect(admin.boards.state?.name).toBe('Alpha');
    await admin.boards.open(org.beta);
    expect(await admin.boards.arrived).toBe(true);
    expect(admin.boards.state?.name).toBe('Beta');
    const count = admin.seen.states.length;
    await page('writer').boards.open(org.alpha);
    const writer = open.at(-1)!;
    await writer.arrived;
    await writer.change(() => [{ t: 'col.add', id: newId(), name: 'To do', pos: 'a0' }]);
    await until(() => writer.status.kind === 'synced');
    expect(admin.seen.states).toHaveLength(count);
  });

  it('know whether everything has arrived, also when the connection comes back', async () => {
    const first = page('admin');
    await first.boards.open(org.alpha);
    expect(await first.boards.complete).toBe(true);
    await first.boards.close();
    const net = { online: false };
    const admin = page('admin', 'admin', net);
    await admin.boards.open(org.alpha);
    expect(await admin.boards.complete).toBe(false);
    admin.networks.get(org.alpha)!.online = true;
    await synced(admin);
    expect(await admin.boards.complete).toBe(true);
  });

  it('opened quickly one after the other end up on the last', async () => {
    const admin = page('admin');
    const first = admin.boards.open(org.alpha);
    const second = admin.boards.open(org.beta);
    await Promise.all([first, second]);
    expect(await admin.boards.arrived).toBe(true);
    expect(admin.boards.state?.id).toBe(org.beta);
  });

  it('say when what was done here is confirmed, and give the whole history', async () => {
    const admin = page('admin');
    await admin.boards.open(org.alpha);
    await synced(admin);
    const id = newId();
    await admin.boards.change(() => [{ t: 'col.add', id, name: 'New', pos: 'a0' }]);
    for (let n = 0; n < 60; n += 1) await admin.boards.change(() => [{ t: 'col.set', id, name: `Column ${n}` }]);
    await until(() => admin.seen.confirmed > 0 && admin.boards.status.kind === 'synced');
    const some = await admin.boards.history(5);
    expect(some.actions).toHaveLength(5);
    expect(some.more).toBe(true);
    const all = await admin.boards.history(100);
    expect(all.actions.length).toBeGreaterThan(59);
    expect(all.more).toBe(false);
    expect(new Set(all.actions.map(({ id }) => id)).size).toBe(all.actions.length);
    expect(admin.boards.can.undo).toBe(true);
    expect(await admin.boards.step('undo')).toMatchObject({ outcome: 'done' });
  });

  it('write down at once what is confirmed, if asked, so that it does not seem unsent', async () => {
    const admin = page('admin', 'admin', { online: true, save: 60_000 });
    await admin.boards.written();
    await admin.boards.open(org.alpha);
    await synced(admin);
    await addColumn(admin, 'Done');
    await until(() => admin.seen.confirmed > 0);
    expect(await countUnsent('admin', org.adminId)).toBe(1);
    await admin.boards.written();
    expect(await countUnsent('admin', org.adminId)).toBe(0);
  });

  it('may be only to look at', async () => {
    const reader = page('reader');
    await reader.boards.open(org.alpha);
    await synced(reader);
    expect(reader.boards.readOnly).toBe(true);
    await org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${org.readerId}`, { rights: 'edit' });
    await until(() => !reader.boards.readOnly);
  });

  it('say which one is no longer accessible', async () => {
    const writer = page('writer');
    await writer.boards.open(org.alpha);
    await synced(writer);
    await org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${org.writerId}`, { rights: null });
    await until(() => writer.seen.over.length);
    expect(writer.seen.over).toEqual([['ended', { id: org.alpha, name: 'Alpha' }, []]]);
    expect(writer.boards.state).toBeNull();
    // One that never arrived has no name.
    await writer.boards.open(org.beta);
    expect(await writer.boards.arrived).toBe(false);
    expect(writer.seen.over[1]).toEqual(['ended', { id: org.beta, name: null }, []]);
  });
});

describe('the boards that are not open', () => {
  const columnsOn = async (board: string): Promise<readonly string[]> => {
    const admin = page('admin', newId());
    await admin.boards.open(board);
    await synced(admin);
    return Object.values(admin.boards.state!.cols).map(({ name }) => name);
  };
  const nothingLeft = (who: 'writer' | 'admin') => vi.waitFor(async () => expect(await countUnsent(who, org[`${who}Id`])).toBe(0), 5_000);

  it('get what was done just before leaving them', async () => {
    const admin = page('admin');
    await admin.boards.open(org.alpha);
    await synced(admin);
    void addColumn(admin, 'In a hurry');
    await admin.boards.open(org.beta);
    expect(admin.boards.state?.id).not.toBe(org.alpha);
    await nothingLeft('admin');
    expect(await columnsOn(org.alpha)).toEqual(['In a hurry']);
    expect(admin.boards.state?.id).toBe(org.beta);
  });

  it('get what was done without a connection, also after starting again on another one', async () => {
    const away = page('admin');
    await away.boards.open(org.alpha);
    await synced(away);
    away.networks.get(org.alpha)!.goOffline();
    await addColumn(away, 'Far away');
    await away.boards.close();

    const net = { online: false };
    const back = page('admin', 'admin', net);
    await back.boards.open(org.beta);
    await until(() => back.boards.status.kind === 'offline');
    await back.boards.visitOthers();
    expect(await countUnsent('admin', org.adminId)).toBe(1);
    net.online = true;
    back.networks.forEach((network) => { network.online = true; });
    await synced(back);
    await nothingLeft('admin');
    expect(await columnsOn(org.alpha)).toEqual(['Far away']);
  });

  it('that are gone take nothing with them in silence', async () => {
    const writer = page('writer');
    await writer.boards.open(org.alpha);
    await synced(writer);
    writer.networks.get(org.alpha)!.goOffline();
    await addColumn(writer, 'Never sent');
    await writer.boards.close();
    await org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${org.writerId}`, { rights: null });

    const back = page('writer');
    await back.boards.visitOthers([]);
    expect(back.seen.gone).toMatchObject([[org.alpha, [{ name: 'Alpha', why: 'ended', batch: { ops: [{ name: 'Never sent' }] } }]]]);
    expect(await boardsHere('writer', org.writerId)).toEqual([]);
    expect(back.seen.over).toEqual([]);
  });

  it('leave no copy here when they are no longer in the list, and only then are asked about', async () => {
    const writer = page('writer');
    await writer.boards.open(org.alpha);
    await synced(writer);
    await writer.boards.close();
    const back = page('writer');
    await back.boards.visitOthers([org.alpha]);
    expect(back.networks.size).toBe(0);
    // The list may be old: the server knows.
    await back.boards.visitOthers([]);
    expect(await boardsHere('writer', org.writerId)).toEqual([{ board: org.alpha, pending: false }]);
    await org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${org.writerId}`, { rights: null });
    await back.boards.visitOthers([]);
    expect(await boardsHere('writer', org.writerId)).toEqual([]);
  });

  it('can be opened while they are being visited, and are left alone after closing', async () => {
    const admin = page('admin');
    await admin.boards.open(org.alpha);
    await synced(admin);
    void addColumn(admin, 'One');
    void admin.boards.open(org.beta);
    await admin.boards.open(org.alpha);
    await synced(admin);
    expect(Object.values(admin.boards.state!.cols)).toHaveLength(1);
    await nothingLeft('admin');
    void addColumn(admin, 'Two');
    await admin.boards.close();
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(await countUnsent('admin', org.adminId)).toBe(1);
  });
});
