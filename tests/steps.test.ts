import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreCard } from '../src/board/archive';
import { BoardSession } from '../src/board/session';
import { newId } from '../src/model/ids';
import type { Op } from '../src/model/schema';
import { columnsOf } from '../src/model/select';
import type { BoardState } from '../src/model/types';
import { collectBlobs, KEPT_FOR, prepareFile, readBlob } from '../src/storage/blobs';
import { commit, createBoard, deleteBoard, duplicateBoard, loadBoard } from '../src/storage/boards';
import { db } from '../src/storage/db';
import { readHistory } from '../src/storage/history';
import { stepBoard } from '../src/storage/steps';
import { id } from './helpers';

const CARD = id('card');
const DAY = 24 * 60 * 60_000;
let board: string;
let columns: readonly string[];

beforeEach(async () => {
  const database = await db();
  await Promise.all((['boards', 'states', 'ops', 'blobs'] as const).map((store) => database.clear(store)));
  const { state } = await createBoard('Work', 1);
  board = state.id;
  columns = columnsOf(state).map((col) => col.id);
});

const act = (...ops: readonly Op[]) => commit(board, ops);
const addCard = (title = 'One', card = CARD) => act({ t: 'card.add', id: card, col: columns[0]!, pos: 'a0', title });
const rename = (title: string, card = CARD) => act({ t: 'card.set', id: card, title });
const undo = async (options = {}) => (await stepBoard(board, 'undo', options)).outcome;
const redo = async () => (await stepBoard(board, 'redo')).outcome;
const state = async (): Promise<BoardState> => (await loadBoard(board)).state;
const cardNow = async (card = CARD) => (await state()).cards[card];
const told = async (card?: string) => (await readHistory(board, 100, card)).actions.map(({ entries }) => entries.map(({ op, kind }) => (kind === 'do' ? '' : `${kind} `) + op!.t).join(', '));

describe('undo and redo', () => {
  it('put a restored card back in the archive, also when its column is there', async () => {
    await addCard();
    await act({ t: 'card.archive', id: CARD });
    await act({ t: 'col.archive', id: columns[0]! });
    await commit(board, restoreCard(await state(), CARD));
    expect(await cardNow()).toMatchObject({ col: columns[1], archived: false });
    expect(await undo()).toBe('done');
    expect(await cardNow()).toMatchObject({ col: columns[0], archived: true });
    expect(await redo()).toBe('done');
    expect(await cardNow()).toMatchObject({ col: columns[1], archived: false });
  });
  it('go back and forth one action at a time, down to a board just created', async () => {
    await addCard();
    await act({ t: 'card.move', id: CARD, col: columns[1]!, pos: 'a0' });
    await act({ t: 'card.set', id: CARD, due: '2026-12-31' });
    expect(await loadBoard(board)).toMatchObject({ canUndo: true, canRedo: false });
    expect(await undo()).toBe('done');
    expect(await cardNow()).toMatchObject({ due: null, col: columns[1] });
    expect(await undo()).toBe('done');
    expect(await cardNow()).toMatchObject({ col: columns[0] });
    expect(await undo()).toBe('done');
    expect(await cardNow()).toMatchObject({ archived: true });
    expect(await loadBoard(board)).toMatchObject({ canUndo: false, canRedo: true });
    expect(await undo()).toBe('nothing');
    for (let n = 0; n < 3; n += 1) expect(await redo()).toBe('done');
    expect(await cardNow()).toMatchObject({ archived: false, col: columns[1], due: '2026-12-31' });
    expect(await redo()).toBe('nothing');
    for (let n = 0; n < 3; n += 1) expect(await undo()).toBe('done');
    expect(await undo()).toBe('nothing');
  });
  it('only add to the log', async () => {
    await addCard();
    const before = await (await db()).getAll('ops');
    await undo();
    expect((await (await db()).getAll('ops')).slice(0, before.length)).toEqual(before);
    expect(await told()).toEqual(['undo card.archive', 'card.add', 'board.set, col.add, col.add, col.add']);
  });
  it('forget what could be redone after a new action, and undo that one', async () => {
    await addCard();
    await act({ t: 'card.archive', id: CARD });
    await undo();
    await rename('New');
    expect(await loadBoard(board)).toMatchObject({ canUndo: true, canRedo: false });
    await undo();
    expect(await cardNow()).toMatchObject({ title: 'One', archived: false });
    await undo();
    expect(await cardNow()).toMatchObject({ archived: true });
  });
  it('mix with new actions as if what was undone had never been', async () => {
    await addCard();
    for (const due of ['2026-01-01', '2026-01-02', '2026-01-03']) await act({ t: 'card.set', id: CARD, due });
    await undo();
    await undo();
    await redo();
    await act({ t: 'card.archive', id: CARD });
    const dues = [];
    for (let n = 0; n < 3; n += 1) { await undo(); dues.push((await cardNow())!.due); }
    expect(dues).toEqual(['2026-01-02', '2026-01-01', null]);
  });
  it('are not touched by saving something as it was', async () => {
    const label = id('label');
    await addCard();
    await act({ t: 'label.add', id: label, name: 'Bug', color: 'red' });
    await act({ t: 'card.archive', id: CARD });
    await undo();
    const { seq } = await loadBoard(board);
    expect(await act({ t: 'label.set', id: label, name: 'Bug', color: 'red' })).toMatchObject({ seq, canUndo: true, canRedo: true });
    expect(await redo()).toBe('done');
  });
  it('can be limited to one action, the last one', async () => {
    const { seq } = await addCard();
    await rename('New');
    expect(await undo({ only: seq })).toBe('later');
    expect(await cardNow()).toMatchObject({ title: 'New', archived: false });
    expect(await undo({ only: seq + 1 })).toBe('done');
  });
  it('bring back a comment as it was, and the name of the board in the list too', async () => {
    await addCard();
    await commit(board, [{ t: 'comment.add', card: CARD, id: id('note'), text: 'Hi' }], { now: 7 });
    await act({ t: 'comment.remove', card: CARD, id: id('note') });
    await undo();
    expect((await cardNow())!.comments).toMatchObject([{ text: 'Hi', at: 7, editedAt: null }]);
    await act({ t: 'board.set', name: 'New' });
    await undo();
    expect((await (await db()).get('boards', board))!.name).toBe('Work');
  });
  it('tell when the board is no longer there', async () => {
    await deleteBoard(board);
    await expect(stepBoard(board, 'undo')).rejects.toMatchObject({ code: 'not-found' });
  });
  it('start again for a copy', async () => {
    await addCard();
    const copy = await duplicateBoard(board);
    expect(copy).toMatchObject({ canUndo: false, canRedo: false });
    expect((await readHistory(copy.state.id, 10)).actions).toEqual([]);
    await commit(copy.state.id, [{ t: 'card.archive', id: CARD }]);
    expect(await cardNow()).toMatchObject({ archived: false });
    expect((await readHistory(copy.state.id, 10, CARD)).actions).toHaveLength(1);
    expect((await readHistory(board, 10, CARD)).actions).toHaveLength(1);
  });
  it('are one step for a text that saves itself', async () => {
    await addCard();
    for (const title of ['T', 'Two', 'Two thr']) await rename(title);
    expect(await told()).toEqual(['card.set', 'card.add', 'board.set, col.add, col.add, col.add']);
    await undo();
    expect((await cardNow())!.title).toBe('One');
    await redo();
    expect((await cardNow())!.title).toBe('Two thr');
    await rename('One');
    await undo();
    expect((await cardNow())!.title).toBe('Two thr');
  });
});

describe('a conflict', () => {
  /** As a change received from somebody else: it is not something to undo here. */
  const byOthers = async (op: Op) => {
    const saved = (await (await db()).get('states', board))!;
    await act(op);
    const now = (await (await db()).get('states', board))!;
    await (await db()).put('states', { ...now, undo: saved.undo, redo: saved.redo });
  };
  it('is told, changes nothing, and does not stop the next undo', async () => {
    await addCard();
    await act({ t: 'card.set', id: CARD, due: '2026-01-01' });
    await byOthers({ t: 'card.set', id: CARD, due: '2026-02-02' });
    expect(await undo()).toBe('changed');
    expect(await cardNow()).toMatchObject({ due: '2026-02-02', archived: false });
    expect(await undo()).toBe('done');
    expect(await cardNow()).toMatchObject({ archived: true });
  });
  it('is shown by the session, though the board is the same', async () => {
    await addCard();
    await byOthers({ t: 'card.set', id: CARD, desc: 'Theirs' });
    const onChange = vi.fn();
    const session = new BoardSession({ onChange, onDeleted: vi.fn(), onError: vi.fn() });
    await session.open(board);
    expect(session.can).toEqual({ undo: true, redo: false });
    expect(await session.step('undo')).toMatchObject({ outcome: 'done' });
    expect(session.can).toEqual({ undo: false, redo: true });
    await byOthers({ t: 'card.restore', id: CARD });
    expect(await session.step('redo')).toMatchObject({ outcome: 'changed' });
    expect(session.can).toEqual({ undo: false, redo: false });
    session.close();
    expect(await session.step('undo')).toBeNull();
  });
});

it('a step passed over is told to the other tabs', async () => {
  await addCard();
  vi.resetModules();
  const heard = vi.fn();
  const stop = (await import('../src/storage/channel')).watchBoards(heard);
  const now = (await (await db()).get('states', board))!;
  await (await db()).put('states', { ...now, state: { ...now.state, cards: {} } });
  expect(await undo()).toBe('changed');
  await vi.waitFor(() => expect(heard).toHaveBeenCalledWith({ type: 'changed', board, seq: now.seq }));
  stop();
});

describe('the files removed', () => {
  const add = async () => {
    const file = await prepareFile(new Blob(['content']));
    await commit(board, [{ t: 'file.add', card: CARD, id: id('file'), name: 'a.txt', mime: 'text/plain', size: file.size, sha: file.sha }], { files: [file] });
    return file.sha;
  };
  it('can come back for 30 days, then only their name is left', async () => {
    await addCard();
    const sha = await add();
    const now = Date.now();
    await act({ t: 'file.remove', card: CARD, id: id('file') });
    await collectBlobs(now + 29 * DAY);
    expect(await readBlob(sha)).not.toBeNull();
    await undo();
    expect((await cardNow())!.files).toHaveLength(1);
    await redo();
    await collectBlobs(Date.now() + KEPT_FOR + DAY);
    expect(await readBlob(sha)).toBeNull();
    expect(await undo()).toBe('file-gone');
    expect((await cardNow())!.files).toEqual([]);
    expect((await readHistory(board, 1, CARD)).actions[0]!.entries[0]!.names.file).toBe('a.txt');
  });
  it('go away at once with a card deleted forever', async () => {
    await addCard();
    const sha = await add();
    await act({ t: 'file.remove', card: CARD, id: id('file') });
    await act({ t: 'card.archive', id: CARD });
    await act({ t: 'card.purge', id: CARD });
    expect(await readBlob(sha)).toBeNull();
  });
});

describe('deleting forever', () => {
  it('leaves no trace of the card, and undo goes on to what was before', async () => {
    const other = id('other');
    await act({ t: 'card.add', id: other, col: columns[0]!, pos: 'a1', title: 'Other' });
    await addCard('Secret');
    await act({ t: 'card.set', id: CARD, desc: 'Secret plans' });
    await act({ t: 'card.archive', id: CARD });
    expect((await act({ t: 'card.purge', id: CARD })).canUndo).toBe(true);
    expect(JSON.stringify(await (await db()).getAll('ops'))).not.toContain('Secret');
    expect(JSON.stringify(await (await db()).getAll('states'))).not.toContain('Secret');
    expect(await told()).toEqual(['card.purge', 'card.add', 'board.set, col.add, col.add, col.add']);
    expect(await undo()).toBe('done');
    expect(await cardNow(other)).toMatchObject({ archived: true });
    expect(await undo()).toBe('nothing');
  });
  it('of a column takes its cards along', async () => {
    await addCard('Secret');
    await act({ t: 'col.archive', id: columns[0]! });
    expect(await act({ t: 'col.purge', id: columns[0]! })).toMatchObject({ canUndo: false, canRedo: false });
    expect(JSON.stringify(await (await db()).getAll('ops'))).not.toMatch(/Secret|To do/);
  });
});

describe('the history', () => {
  it('is read from the last action, a few at a time', async () => {
    await addCard();
    for (let n = 0; n < 5; n += 1) await act({ t: 'card.set', id: CARD, due: `2026-01-0${n + 1}` });
    const page = await readHistory(board, 3);
    expect(page.actions.map(({ entries }) => (entries[0]!.op as { due: string }).due)).toEqual(['2026-01-05', '2026-01-04', '2026-01-03']);
    expect(page.more).toBe(true);
    expect((await readHistory(board, 7)).more).toBe(false);
  });
  it('of a card has only what happened to it, also from elsewhere', async () => {
    const [other, label] = [id('other'), newId()];
    await addCard();
    await addCard('Other', other);
    await act({ t: 'label.add', id: label, name: 'Bug', color: 'red' }, { t: 'card.label', id: CARD, label, on: true });
    await act({ t: 'label.remove', id: label });
    await rename('Changed', other);
    expect(await told(CARD)).toEqual(['label.remove', 'card.label', 'card.add']);
    expect(await told(other)).toEqual(['card.set', 'card.add']);
  });
});
