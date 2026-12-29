import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KanbanError, messageFor } from '../src/errors';
import { newId } from '../src/model/ids';
import type { Op } from '../src/model/schema';
import { columnsOf } from '../src/model/select';
import { emptyState } from '../src/model/state';
import type { BoardState } from '../src/model/types';
import { apply } from '../src/reducer';
import { collectBlobs, prepareFile, readBlob, requestPersistence } from '../src/storage/blobs';
import { commit, createBoard, deleteBoard, listBoards, loadBoard, openBoard } from '../src/storage/boards';
import { watchBoards, type BoardEvent } from '../src/storage/channel';
import { db, MIGRATIONS, openDatabase } from '../src/storage/db';

const STORES = ['boards', 'states', 'ops', 'blobs', 'shared', 'outbox', 'lost', 'servers'] as const;

beforeEach(async () => {
  const database = await db();
  await Promise.all(STORES.map((store) => database.clear(store)));
});
afterEach(() => vi.restoreAllMocks());

const addCard = (state: BoardState, title = 'Card', id = newId()): Op =>
  ({ t: 'card.add', id, col: columnsOf(state)[0]!.id, pos: 'a0', title });
const logOf = async (board: string) => (await (await db()).getAll('ops')).filter((entry) => entry.board === board);

describe('boards', () => {
  it('start with three columns, the last one for completed cards', async () => {
    const { state } = await createBoard('Work', 5);
    expect(state.name).toBe('Work');
    expect(columnsOf(state).map((c) => [c.name, c.done])).toEqual([['To do', false], ['Doing', false], ['Done', true]]);
    expect((await loadBoard(state.id)).state).toEqual(state);
  });
  it('refuse a name that is not valid, and save nothing', async () => {
    await expect(createBoard('  ')).rejects.toMatchObject({ code: 'invalid-op' });
    expect(await listBoards()).toEqual([]);
  });
  it('are listed from the last one opened, with their current name', async () => {
    const a = (await createBoard('A', 1)).state;
    const b = (await createBoard('B', 2)).state;
    await openBoard(a.id, 3);
    await commit(b.id, [{ t: 'board.set', name: 'B2' }]);
    expect(await listBoards()).toEqual([
      { id: a.id, name: 'A', createdAt: 1, openedAt: 3 }, { id: b.id, name: 'B2', createdAt: 2, openedAt: 2 },
    ]);
  });
  it('are deleted with everything they contain, and only them', async () => {
    const a = (await createBoard('A')).state;
    const b = (await createBoard('B')).state;
    await deleteBoard(a.id);
    expect((await listBoards()).map((board) => board.id)).toEqual([b.id]);
    expect(await logOf(a.id)).toEqual([]);
    expect(await logOf(b.id)).not.toEqual([]);
    for (const use of [loadBoard, openBoard]) await expect(use(a.id)).rejects.toMatchObject({ code: 'not-found' });
    await expect(commit(a.id, [{ t: 'board.set', name: 'X' }])).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('commit', () => {
  it('starts with the columns that the user has chosen', async () => {
    const { state } = await createBoard('Work', 1, [{ name: 'Ideas', done: false }, { name: 'Dropped', done: true }, { name: 'Shipped', done: true }]);
    expect(columnsOf(state).map(({ name, done }) => [name, done])).toEqual([['Ideas', false], ['Dropped', true], ['Shipped', true]]);
  });
  it('saves the state and an op log that leads to it', async () => {
    const { state } = await createBoard('Work', 1);
    const card = newId();
    const saved = await commit(state.id, [addCard(state, 'One', card), { t: 'card.archive', id: card }], { now: 7 });
    expect(saved.state.cards[card]).toMatchObject({ title: 'One', archived: true, createdAt: 7 });
    expect(await loadBoard(state.id)).toEqual(saved);
    const log = await logOf(state.id);
    expect(log.map((entry) => entry.seq)).toEqual(log.map((_, n) => n + 1));
    expect(new Set(log.map((entry) => entry.batch)).size).toBe(2);
    const { emptyState } = await import('../src/model/state');
    expect(log.reduce((s, { op, author, at }) => apply(s, op, { author, at }), emptyState(state.id))).toEqual(saved.state);
  });
  it('saves all the ops or none', async () => {
    const { state } = await createBoard('Work');
    const before = await loadBoard(state.id);
    await expect(commit(state.id, [addCard(state), { t: 'card.archive', id: newId() }]))
      .rejects.toMatchObject({ code: 'invalid-op', cause: 'missing' });
    expect(await loadBoard(state.id)).toEqual(before);
  });
  it('does nothing without ops', async () => {
    const { state } = await createBoard('Work');
    expect((await commit(state.id, [])).state).toEqual(state);
    expect(await logOf(state.id)).toHaveLength(4);
  });
  it('loses nothing when two tabs write together', async () => {
    const { state } = await createBoard('Work');
    vi.resetModules();
    const otherTab = await import('../src/storage/boards');
    await Promise.all(Array.from({ length: 40 }, (_, n) => (n % 2 ? commit : otherTab.commit)(state.id, [addCard(state, `Card ${n}`)])));
    const { state: after, seq } = await loadBoard(state.id);
    expect(Object.values(after.cards).map((c) => c.title).toSorted()).toEqual(Array.from({ length: 40 }, (_, n) => `Card ${n}`).toSorted());
    expect(seq).toBe(44);
  });
  it('keeps the whole log', async () => {
    const { state } = await createBoard('Work');
    const { seq } = await commit(state.id, Array.from({ length: 1500 }, (_, n): Op => ({ t: 'board.set', name: `N${n}` })));
    expect(seq).toBe(1504);
    expect(await logOf(state.id)).toHaveLength(1504);
  });
  it('says when the disk is full, and keeps what was there', async () => {
    const { state } = await createBoard('Work');
    const before = await loadBoard(state.id);
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await expect(commit(state.id, [addCard(state)])).rejects.toMatchObject({ code: 'storage-full' });
    put.mockRestore();
    expect(await loadBoard(state.id)).toEqual(before);
    expect(await logOf(state.id)).toHaveLength(4);
  });
  it('reports any other storage failure', async () => {
    const { state } = await createBoard('Work');
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('broken'); });
    await expect(commit(state.id, [addCard(state)])).rejects.toMatchObject({ code: 'storage' });
  });
  it('leaves no failure unhandled when the log cannot be written', async () => {
    const { state } = await createBoard('Work');
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'ops') throw new Error('broken');
      return put.apply(this, args);
    });
    await expect(commit(state.id, [addCard(state)])).rejects.toMatchObject({ code: 'storage' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('attachments', () => {
  async function withFile(content = 'hello') {
    const { state } = await createBoard('Work');
    const card = newId();
    const file = await prepareFile(new Blob([content]));
    const add: Op = { t: 'file.add', card, id: newId(), name: 'a.txt', mime: 'text/plain', size: file.size, sha: file.sha };
    return { state, card, file, ops: [addCard(state, 'Card', card), add] };
  }
  it('are saved together with the op that adds them', async () => {
    const { state, file, ops } = await withFile();
    expect(file.sha).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    await commit(state.id, ops, { files: [file] });
    expect(await (await readBlob(file.sha))!.text()).toBe('hello');
  });
  it('are refused when the content is missing', async () => {
    const { state, ops } = await withFile('never saved');
    await expect(commit(state.id, ops)).rejects.toMatchObject({ code: 'missing-file' });
    expect((await loadBoard(state.id)).state.cards).toEqual({});
  });
  it('are not saved if the op is refused', async () => {
    const { state, file, ops } = await withFile('refused');
    await expect(commit(state.id, ops.slice(1), { files: [file] })).rejects.toMatchObject({ code: 'invalid-op' });
    expect(await readBlob(file.sha)).toBeNull();
  });
  it('are not saved when no op adds them', async () => {
    const { state, file, ops } = await withFile('unused');
    await commit(state.id, ops.slice(0, 1), { files: [file] });
    expect(await readBlob(file.sha)).toBeNull();
  });
  it('have a size limit', async () => {
    await expect(prepareFile({ size: 20 * 1024 * 1024 + 1 } as Blob)).rejects.toMatchObject({ code: 'file-too-large' });
  });
  it('are deleted only when no board uses them any more', async () => {
    const one = await withFile('shared');
    const two = await withFile('shared');
    await commit(one.state.id, one.ops, { files: [one.file] });
    await commit(two.state.id, two.ops);
    await deleteBoard(one.state.id);
    expect(await readBlob(one.file.sha)).not.toBeNull();
    await commit(two.state.id, [{ t: 'card.archive', id: two.card }]);
    await collectBlobs();
    expect(await readBlob(one.file.sha)).not.toBeNull();
    await commit(two.state.id, [{ t: 'card.purge', id: two.card }]);
    await collectBlobs();
    expect(await readBlob(one.file.sha)).toBeNull();
  });
});

describe('other tabs', () => {
  it('hear about changes, but not about their own', async () => {
    const own: BoardEvent[] = [];
    const heard: BoardEvent[] = [];
    const stop = watchBoards((event) => own.push(event));
    vi.resetModules();
    const stopOther = (await import('../src/storage/channel')).watchBoards((event) => heard.push(event));
    const { state, seq } = await createBoard('Work');
    await deleteBoard(state.id);
    await vi.waitFor(() => expect(heard).toEqual([
      { type: 'changed', board: state.id, seq }, { type: 'deleted', board: state.id },
    ]));
    expect(own).toEqual([]);
    stop();
    stopOther();
  });
  it('hear nothing about a change that failed', async () => {
    const { state } = await createBoard('Work');
    vi.resetModules();
    const heard = vi.fn();
    const stop = (await import('../src/storage/channel')).watchBoards(heard);
    await commit(state.id, [{ t: 'card.archive', id: newId() }]).catch(() => undefined);
    await commit(state.id, [{ t: 'board.set', name: 'Good' }]);
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
    expect(heard.mock.calls).toEqual([[{ type: 'changed', board: state.id, seq: 5 }]]);
    stop();
  });
});

describe('database', () => {
  it('can be upgraded from every earlier version', async () => {
    for (let from = 1; from <= MIGRATIONS.length; from += 1) {
      (await openDatabase(`from-${from}`, () => undefined, MIGRATIONS.slice(0, from))).close();
      const upgraded = await openDatabase(`from-${from}`, () => undefined);
      expect([...upgraded.objectStoreNames]).toEqual([...STORES].toSorted());
      upgraded.close();
    }
  });
  it('gives a name to the checklist of the boards made with version 1', async () => {
    const card = 'card00000000';
    const old = await openDatabase('checklists', () => undefined, MIGRATIONS.slice(0, 1));
    const item = { id: 'item00000000', text: 'Step', done: true, pos: 'a3' };
    const saved = (id: string, checklist: unknown) => ({ id, seq: 1, state: { ...emptyState(id), cards: { [card]: { id: card, title: 'Kept', checklist } } } }) as never;
    await old.put('states', saved('one', [item]));
    await old.put('states', saved('two', []));
    const op = { t: 'check.add', card, id: item.id, text: 'Step', pos: 'a3' };
    const entry = { board: 'one', batch: 'b', author: null, at: 1 };
    await old.put('ops', { ...entry, seq: 1, op } as never);
    await old.put('ops', { ...entry, seq: 2, op: { t: 'board.set', name: 'X' } } as never);
    old.close();
    const upgraded = await openDatabase('checklists', () => undefined);
    expect((await upgraded.get('states', 'one'))!.state.cards[card]).toEqual({
      id: card, title: 'Kept', checklists: [{ id: card, name: 'Checklist', pos: 'a0' }], checks: [{ ...item, list: card }], deletedComments: [], needs: [], places: {}, color: null, estimate: null,
    });
    expect((await upgraded.get('states', 'one'))!.state).toMatchObject({ description: '' });
    expect(await upgraded.get('states', 'one')).toMatchObject({ undo: null, redo: null });
    expect((await upgraded.get('states', 'one'))!.state.color).toBeNull();
    expect((await upgraded.get('states', 'two'))!.state.cards[card]).toMatchObject({ checklists: [], checks: [] });
    expect((await upgraded.getAll('ops')).map((logged) => logged.op)).toEqual([{ ...op, list: card }, { t: 'board.set', name: 'X' }]);
    // It is in the history of its card, but it cannot be undone.
    expect(await upgraded.getAllFromIndex('ops', 'card')).toMatchObject([{ seq: 1, undo: [], kind: 'do', cards: [['one', card, 1]] }]);
    upgraded.close();
  });
  it('forgets what the boards of version 1.0.0 had for a plan that was withdrawn', async () => {
    const old = await openDatabase('withdrawn', () => undefined, MIGRATIONS.slice(0, 4));
    const { description: _, ...state } = emptyState('one');
    const file = { id: 'file00000000', name: 'a', mime: 'a/b', size: 1, sha: 'x' };
    await old.put('states', { id: 'one', seq: 1, undo: null, redo: null, state: { ...state, notify: { created: true }, cards: { c: { id: 'c', files: [{ ...file, msg: null }] } } } } as never);
    await old.put('ops', { board: 'one', seq: 1, op: { t: 'board.set', name: 'X', notify: { created: true } }, undo: [{ t: 'board.set', notify: {} }], cards: [] } as never);
    old.close();
    const upgraded = await openDatabase('withdrawn', () => undefined);
    expect((await upgraded.get('states', 'one'))!.state).toEqual({ ...state, description: '', cards: { c: { id: 'c', files: [file], needs: [], places: {}, color: null, estimate: null } } });
    expect(await upgraded.get('ops', ['one', 1])).toMatchObject({ op: { t: 'board.set', name: 'X' }, undo: [{ t: 'board.set' }] });
    expect(JSON.stringify(await upgraded.getAll('ops'))).not.toContain('notify');
    upgraded.close();
  });
  it('gives dependencies and whiteboards to the boards that did not have them, shared ones too', async () => {
    const old = await openDatabase('needs', () => undefined, MIGRATIONS.slice(0, 6));
    const { whiteboards: _, ...state } = emptyState('one');
    const saved = { id: 'one', state: { ...state, name: 'Kept', cards: { c: { id: 'c', title: 'Kept' } } } };
    await old.put('states', { ...saved, seq: 3, undo: 2, redo: null } as never);
    await old.put('shared', { ...saved, server: 's', user: 'u', board: 'two', seq: 9 } as never);
    old.close();
    const upgraded = await openDatabase('needs', () => undefined);
    const wanted = { state: { name: 'Kept', whiteboards: {}, cards: { c: { title: 'Kept', needs: [], places: {} } } } };
    expect(await upgraded.get('states', 'one')).toMatchObject({ ...wanted, seq: 3, undo: 2 });
    expect(await upgraded.get('shared', ['s', 'u', 'two'])).toMatchObject({ ...wanted, seq: 9 });
    upgraded.close();
  });
  it('gives a color to the cards that did not have one, those of shared boards too', async () => {
    const old = await openDatabase('colors', () => undefined, MIGRATIONS.slice(0, 7));
    const card = { id: 'c', title: 'Kept', needs: ['d'], places: { w: { x: 1, y: 2 } } };
    const saved = { id: 'one', state: { ...emptyState('one'), cards: { c: card, d: { id: 'd', color: 'red' } } } };
    await old.put('states', { ...saved, seq: 3, undo: 2, redo: null } as never);
    await old.put('shared', { ...saved, server: 's', user: 'u', board: 'two', seq: 9 } as never);
    old.close();
    const upgraded = await openDatabase('colors', () => undefined);
    const cards = { c: { ...card, color: null }, d: { id: 'd', color: 'red' } };
    expect(await upgraded.get('states', 'one')).toMatchObject({ state: { cards }, seq: 3, undo: 2 });
    expect(await upgraded.get('shared', ['s', 'u', 'two'])).toMatchObject({ state: { cards }, seq: 9 });
    upgraded.close();
  });
  it('leaves everything as it was if a migration fails', async () => {
    const old = await openDatabase('failing', () => undefined, MIGRATIONS.slice(0, 1));
    await old.put('boards', { id: 'b', name: 'Kept', createdAt: 1, openedAt: 1 });
    old.close();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(openDatabase('failing', () => undefined, [MIGRATIONS[0]!, async (_, tx) => {
      await tx.objectStore('boards').clear();
      throw new Error('broken');
    }])).rejects.toThrow();
    expect(log).toHaveBeenCalledOnce();
    const again = await openDatabase('failing', () => undefined, MIGRATIONS.slice(0, 1));
    expect(await again.get('boards', 'b')).toMatchObject({ name: 'Kept' });
    again.close();
  });
  it('runs only the new migrations, keeps the data, and makes older tabs let go', async () => {
    const lost = vi.fn();
    const old = await openDatabase('next', lost);
    await old.put('boards', { id: 'b', name: 'Kept', createdAt: 1, openedAt: 1 });
    const extra = vi.fn();
    const next = await openDatabase('next', () => undefined, [...MIGRATIONS, extra]);
    expect(extra).toHaveBeenCalledOnce();
    expect(next.version).toBe(MIGRATIONS.length + 1);
    expect(await next.get('boards', 'b')).toMatchObject({ name: 'Kept' });
    expect(lost).toHaveBeenCalledOnce();
    next.close();
  });
  it('asks to be kept, and copes with a refusal or an old browser', async () => {
    vi.stubGlobal('navigator', { storage: { persist: async () => true } });
    expect(await requestPersistence()).toBe(true);
    vi.stubGlobal('navigator', { storage: { persist: async () => { throw new Error('no'); } } });
    expect(await requestPersistence()).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('messageFor', () => {
  it('explains known errors and hides the others', () => {
    expect(messageFor(new KanbanError('storage-full'))).toMatch(/space/);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(messageFor(new TypeError('x is undefined'))).toBe('Something went wrong. Please try again.');
    expect(log).toHaveBeenCalledOnce();
  });
});
