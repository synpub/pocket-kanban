import 'fake-indexeddb/auto';
import * as fc from 'fast-check';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newId } from '../src/model/ids';
import { parseOp, type Op } from '../src/model/schema';
import { columnsOf } from '../src/model/select';
import type { BoardState } from '../src/model/types';
import { collectBlobs, KEPT_FOR, prepareFile, readBlob } from '../src/storage/blobs';
import { commit, createBoard, deleteBoard, listBoards, loadBoard } from '../src/storage/boards';
import { db } from '../src/storage/db';
import { boardSpaces } from '../src/storage/space';
import { stepBoard } from '../src/storage/steps';
import { exportBoard } from '../src/transfer/export';
import { importBoard } from '../src/transfer/import';
import { makeZip, MAX_CONTENT, ZipReader } from '../src/transfer/zip';
import { history } from './arbitraries';
import { id } from './helpers';

const STORES = ['boards', 'states', 'ops', 'blobs', 'shared', 'outbox', 'lost'] as const;
const clear = async (): Promise<void> => { const database = await db(); await Promise.all(STORES.map((store) => database.clear(store))); };
beforeEach(clear);

const CARD = id('card');
const picture = new Uint8Array([1, 2, 3, 0x50, 0x4b, 3, 4, 0x50, 0x4b, 7, 8]);
type Json = Record<string, unknown>;

/** A board with a file on a card, one that was removed, a deleted comment, and something to redo. */
async function sampleBoard(): Promise<{ board: string; kept: string; removed: string }> {
  const { state } = await createBoard('Work: a/b', 1);
  const board = state.id;
  const [kept, removed] = [await prepareFile(new Blob([picture])), await prepareFile(new Blob(['old']))];
  const file = (name: string, { sha, size }: typeof kept): Op => ({ t: 'file.add', card: CARD, id: id(name), name, mime: 'image/png', size, sha });
  await commit(board, [{ t: 'card.add', id: CARD, col: columnsOf(state)[0]!.id, pos: 'a0', title: 'Però 😀', due: '2026-12-31' }]);
  await commit(board, [file('kept', kept), file('removed', removed)], { files: [kept, removed] });
  await commit(board, [{ t: 'file.remove', card: CARD, id: id('removed') }]);
  await commit(board, [{ t: 'comment.add', card: CARD, id: id('note'), text: 'One' }]);
  await commit(board, [{ t: 'comment.remove', card: CARD, id: id('note') }]);
  await commit(board, [{ t: 'card.set', id: CARD, title: 'Then' }]);
  await stepBoard(board, 'undo');
  return { board, kept: kept.sha, removed: removed.sha };
}

const exported = async (board: string): Promise<Record<string, Uint8Array>> => unzipSync(new Uint8Array(await (await exportBoard(board)).file.arrayBuffer()));
const zipped = (files: Record<string, Uint8Array>): Blob => new Blob([zipSync(files) as Uint8Array<ArrayBuffer>]);
/** The exported file, with something else in the description of the board. */
async function changed(board: string, change: (data: Json & { state: BoardState; log: Json[] }) => Json | void): Promise<Blob> {
  const files = await exported(board);
  const data = JSON.parse(new TextDecoder().decode(files['board.json']));
  return zipped({ ...files, 'board.json': strToU8(JSON.stringify(change(data) ?? data)) });
}
const logOf = async (board: string) => (await (await db()).getAll('ops', IDBKeyRange.bound([board, 0], [board, Infinity])));
const without = (value: unknown, board: string): unknown => JSON.parse(JSON.stringify(value).replaceAll(board, 'X'));

describe('the space of each board', () => {
  it('tells the files on the cards from those that were removed', async () => {
    const { board } = await sampleBoard();
    const { state } = await createBoard('Empty', 2);
    expect(await boardSpaces()).toEqual([{ id: state.id, name: 'Empty', used: 0, removed: 0 }, { id: board, name: 'Work: a/b', used: picture.length, removed: 3 }]);
    await collectBlobs(Date.now() + 2 * KEPT_FOR);
    expect((await boardSpaces())[1]).toMatchObject({ used: picture.length, removed: 0 });
  });
});

describe('export and import', () => {
  it('keep the color of the board, and accept the files from before there was one', async () => {
    const { board } = await sampleBoard();
    await commit(board, [{ t: 'board.set', color: 'pink' }]);
    const { id: copy } = await importBoard((await exportBoard(board)).file);
    expect((await loadBoard(copy)).state.color).toBe('pink');
    const older = await changed(board, (data) => { delete (data.state as unknown as Json).color; (data as Json).format = 1; });
    expect((await loadBoard((await importBoard(older)).id)).state.color).toBeNull();
  });
  it('give the same board, with a new ID', async () => {
    const { board, kept, removed } = await sampleBoard();
    const before = await loadBoard(board);
    const log = await logOf(board);
    const { name, file } = await exportBoard(board, Date.UTC(2026, 11, 24, 12));
    expect(name).toBe('Work- a-b 2026-12-24.zip');
    await clear();
    const { id: copy, missing } = await importBoard(file, 9_999_999_999_999);
    expect(missing).toBe(0);
    expect(copy).not.toBe(board);
    expect(without(await loadBoard(copy), copy)).toEqual(without(before, board));
    expect(without(await logOf(copy), copy)).toEqual(without(log, board));
    expect(await listBoards()).toEqual([{ id: copy, name: 'Work: a/b', createdAt: 1, openedAt: 9_999_999_999_999 }]);
    expect(new Uint8Array(await (await readBlob(kept))!.arrayBuffer())).toEqual(picture);
    expect(await (await readBlob(removed))!.text()).toBe('old');
  });
  it('leave everything to undo and redo, removed files included', async () => {
    const { board } = await sampleBoard();
    const { file } = await exportBoard(board);
    await clear();
    const { id: copy } = await importBoard(file);
    expect((await stepBoard(copy, 'redo')).board.state.cards[CARD]!.title).toBe('Then');
    for (let n = 0; n < 4; n += 1) expect((await stepBoard(copy, 'undo')).outcome).toBe('done');
    const { files, comments } = (await loadBoard(copy)).state.cards[CARD]!;
    expect(files.map((one) => one.name)).toEqual(['kept', 'removed']);
    expect(comments).toEqual([]);
  });
  it('never touch the boards that are already there', async () => {
    const { board, kept } = await sampleBoard();
    const { file } = await exportBoard(board);
    const before = await loadBoard(board);
    const { id: copy } = await importBoard(file);
    expect(await loadBoard(board)).toEqual(before);
    await commit(copy, [{ t: 'card.set', id: CARD, title: 'Only here' }]);
    await deleteBoard(board);
    expect((await loadBoard(copy)).state.cards[CARD]!.title).toBe('Only here');
    expect(await readBlob(kept)).not.toBeNull();
  });
  it('work for any history', async () => {
    await fc.assert(fc.asyncProperty(history, async (steps) => {
      await clear();
      const { id: board } = (await createBoard('Any')).state;
      for (const [input] of steps) {
        const op = parseOp(input);
        if (op) await commit(board, [op]).catch(() => undefined);
      }
      await stepBoard(board, 'undo');
      const [before, log] = [await loadBoard(board), await logOf(board)];
      const { id: copy } = await importBoard((await exportBoard(board)).file);
      expect(without(await loadBoard(copy), copy)).toEqual(without(before, board));
      expect(without(await logOf(copy), copy)).toEqual(without(log, board));
    }), { numRuns: 15 });
  });
  it('say how many files had already lost their content', async () => {
    const { board, kept } = await sampleBoard();
    await (await db()).delete('blobs', kept);
    const { file } = await exportBoard(board);
    expect(await importBoard(file)).toMatchObject({ missing: 1 });
  });
  it('do not keep removed files longer because of a wrong clock', async () => {
    const { board, removed } = await sampleBoard();
    const file = await changed(board, ({ log }) => { for (const entry of log) entry.at = 8_000_000_000_000_000; });
    await clear();
    await importBoard(file);
    await collectBlobs(Date.now() + KEPT_FOR + 1000);
    expect(await readBlob(removed)).toBeNull();
  });
  it('refuse a board that is no longer there', async () => {
    await expect(exportBoard('gone')).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('a file that cannot be trusted', () => {
  const refused = async (file: Blob, code: string): Promise<void> => {
    const database = await db();
    const count = async () => Promise.all(STORES.map((store) => database.count(store)));
    const before = await count();
    await expect(importBoard(file)).rejects.toMatchObject({ code });
    expect(await count()).toEqual(before);
  };

  it('can still be read if it was made by version 1.0.0', async () => {
    const { board } = await sampleBoard();
    const old = await changed(board, ({ state, log, ...data }) => {
      const { description: _, ...rest } = state;
      const cards = Object.fromEntries(Object.entries(state.cards).map(([key, card]) => [key, { ...card, files: card.files.map((file) => ({ ...file, msg: null })) }]));
      return { ...data, format: 1, state: { ...rest, notify: { created: true }, cards }, log: log.map((entry) => ((entry.op as Json).t === 'board.set' ? { ...entry, op: { ...entry.op as Json, notify: { created: true } } } : entry)) };
    });
    const { id: copy } = await importBoard(old);
    expect(without((await loadBoard(copy)).state, copy)).toEqual(without((await loadBoard(board)).state, board));
    expect(without(await logOf(copy), copy)).toEqual(without(await logOf(board), board));
    await refused(await changed(board, (data) => ({ ...data, format: 1, state: null })), 'damaged-file');
  });
  it('can still be read if it is from before dependencies and whiteboards', async () => {
    const { board } = await sampleBoard();
    const old = await changed(board, ({ state, ...data }) => {
      const { whiteboards: _, ...rest } = state;
      return { ...data, format: 2, state: { ...rest, cards: Object.fromEntries(Object.entries(state.cards).map(([key, { needs: __, places: ___, ...card }]) => [key, card])) } };
    });
    const { id: copy } = await importBoard(old);
    expect(without((await loadBoard(copy)).state, copy)).toEqual(without((await loadBoard(board)).state, board));
  });
  it('is refused if it has people with an account: there are none on this computer', async () => {
    const { board } = await sampleBoard();
    await refused(await changed(board, (data) => ({ ...data, state: { ...data.state, people: { 'u:user00000001': { id: 'u:user00000001', name: 'X' } } } })), 'damaged-file');
  });
  it('is refused if it is something else', async () => {
    const { board } = await sampleBoard();
    await refused(new Blob([]), 'not-a-board');
    await refused(new Blob(['hello']), 'not-a-board');
    await refused(zipped({ 'readme.txt': strToU8('hello') }), 'not-a-board');
    await refused(await changed(board, (data) => ({ ...data, app: 'other' })), 'not-a-board');
    await refused(await changed(board, (data) => ({ ...data, format: 4 })), 'newer-file');
  });
  it('is refused if it is cut or broken', async () => {
    const { board, kept } = await sampleBoard();
    const { file } = await exportBoard(board);
    await refused(file.slice(0, file.size - 30), 'damaged-file');
    const files = await exported(board);
    await refused(zipped({ ...files, [`files/${kept}`]: strToU8('something else') }), 'damaged-file');
    for (const text of ['{', '1', 'null']) await refused(zipped({ 'board.json': strToU8(text) }), 'damaged-file');
    await refused(zipped({ 'board.json': new Uint8Array([0xff, 0xfe]) }), 'damaged-file');
  });
  it('is refused if a path goes outside of it', async () => {
    const { board } = await sampleBoard();
    const files = await exported(board);
    for (const name of ['../evil', '/etc/passwd', 'files/../../evil', 'C:/evil', 'a\\b', 'files/..']) await refused(zipped({ ...files, [name]: strToU8('x') }), 'damaged-file');
    // What other programs add is only passed over.
    await expect(importBoard(zipped({ ...files, '__MACOSX/._board.json': strToU8('x'), 'files/': new Uint8Array() }))).resolves.toBeDefined();
  });
  it('is refused if it holds too much, before extracting it', async () => {
    const huge = zipSync({ 'board.json': Uint8Array.from({ length: 600_000 }, (_, n) => (n * 7919) >> 3) }, { level: 0 });
    const view = new DataView(huge.buffer);
    const list = huge.findLastIndex((_, at) => view.byteLength - at >= 4 && view.getUint32(at, true) === 0x02014b50);
    // As if it were compressed, and held more than 500 MB.
    view.setUint16(list + 10, 8, true);
    view.setUint32(list + 24, MAX_CONTENT + 1, true);
    await refused(new Blob([huge]), 'too-large-for-a-file');
    const large = { size: MAX_CONTENT * 2, arrayBuffer: vi.fn() } as unknown as Blob;
    await refused(large, 'too-large-for-a-file');
    expect(large.arrayBuffer).not.toHaveBeenCalled();
  });
  it('is refused if anything in the board is not as it should be', async () => {
    const { board } = await sampleBoard();
    const other = newId();
    const cases: readonly [string, (state: any, data: any) => void][] = [
      ['a name too long', (state) => { state.name = 'x'.repeat(81); }],
      ['something more', (state) => { state.extra = 1; }],
      ['a card under another ID', (state) => { state.cards[other] = state.cards[CARD]; }],
      ['a card in no column', (state) => { state.cards[CARD].col = other; }],
      ['a label that is not there', (state) => { state.cards[CARD].labels = [other]; }],
      ['a person that is not there', (state) => { state.cards[CARD].people = [other]; }],
      ['a mention of nobody', (state) => { state.cards[CARD].deletedComments[0].mentions = [other]; }],
      ['an item of no checklist', (state) => { state.cards[CARD].checks = [{ id: other, list: other, text: 'x', done: false, pos: 'a0' }]; }],
      ['a comment twice', (state) => { state.cards[CARD].comments = state.cards[CARD].deletedComments; }],
      ['a file twice', (state) => { state.cards[CARD].files.push(state.cards[CARD].files[0]); }],
      ['a size that is not true', (state) => { state.cards[CARD].files[0].size = 5; }],
      ['something deleted forever', (state) => { state.purged = [CARD]; }],
      ['a type with code in it', (state) => { state.cards[CARD].files[0].mime = 'text/html;x'; }],
      ['a day that does not exist', (state) => { state.cards[CARD].due = '2026-02-30'; }],
      ['a change that does not exist', (_, data) => { data.log[0].op = { t: 'evil' }; }],
      ['a way back that does not exist', (_, data) => { data.log[0].undo = [1]; }],
      ['changes out of order', (_, data) => { data.log[1].seq = 1; }],
      ['a change after the last', (_, data) => { data.seq = 3; data.undo = null; data.redo = null; }],
      ['a circle of changes', (_, data) => { data.log.at(-1).prev = data.log.at(-1).seq; }],
      ['nothing to undo', (_, data) => { data.undo = 999; }],
      ['a name that is not text', (_, data) => { data.log[0].names = { card: 1 }; }],
      ['no history', (_, data) => { delete data.log; }],
      ['a number that cannot grow', (_, data) => { data.seq = Number.MAX_SAFE_INTEGER; }],
      ['deleting forever as a way back', (_, data) => { data.log.at(-1).undo = [{ t: 'card.purge', id: CARD }]; }],
      ['a merge as a way back', (_, data) => { data.log.at(-1).undo = [{ t: 'person.merge', from: other, to: id('anna') }]; }],
    ];
    for (const [why, change] of cases) {
      const file = await changed(board, (data) => { change(data.state, data); });
      await refused(file, 'damaged-file').catch((cause: unknown) => { throw new Error(why, { cause }); });
    }
  });
  it('is taken again if another tab sweeps its files away meanwhile', async () => {
    const { board, kept } = await sampleBoard();
    const { file } = await exportBoard(board);
    await clear();
    const getKey = vi.spyOn(IDBObjectStore.prototype, 'getKey').mockImplementationOnce(function (this: IDBObjectStore) { return this.get('swept') as IDBRequest; });
    expect(await importBoard(file)).toMatchObject({ missing: 0 });
    getKey.mockRestore();
    expect(await readBlob(kept)).not.toBeNull();
  });
  it('leaves nothing behind when the disk is full', async () => {
    const { board } = await sampleBoard();
    const { file } = await exportBoard(board);
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await expect(importBoard(file)).rejects.toMatchObject({ code: 'storage-full' });
    put.mockRestore();
    expect(await listBoards()).toHaveLength(1);
  });
});

describe('a ZIP file', () => {
  it('is read a group at a time', async () => {
    const names = Array.from({ length: 5 }, (_, n) => `files/${n}`);
    const zip = await ZipReader.open(await makeZip(names.map((name) => ({ name, content: new Blob([new Uint8Array(20 * 1024 * 1024)]) }))));
    const found = [...zip.extract([...names, 'files/none'])];
    expect(found.map(([name, bytes]) => [name, bytes.length])).toEqual(names.map((name) => [name, 20 * 1024 * 1024]));
  });
});
