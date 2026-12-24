import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addCard, addColumn, indexInColumn, moveCard, moveColumn, nudgeCard, nudgeColumn } from '../src/board/actions';
import { dayOf, dueStatus, formatDue } from '../src/board/dates';
import { reuseEqual } from '../src/board/reuse';
import { BoardSession } from '../src/board/session';
import type { Op } from '../src/model/schema';
import { undoArchiveCard, undoArchiveColumn, undoMoveCard, undoMoveColumn } from '../src/board/undo';
import { cardsIn, columnsOf } from '../src/model/select';
import { emptyState } from '../src/model/state';
import type { BoardState } from '../src/model/types';
import { commit, createBoard, deleteBoard, duplicateBoard, listBoards, loadBoard } from '../src/storage/boards';
import { BOARD, id, run } from './helpers';

const [A, B] = [id('colA'), id('colB')];
const card = (name: string, col: string, pos: string): Op => ({ t: 'card.add', id: id(name), col, pos, title: name });
/** Two columns; c1 and c2 share a position, as after two people add a card at once. */
const board = (): BoardState => run(emptyState(BOARD), [
  { t: 'col.add', id: A, name: 'A', pos: 'a0' }, { t: 'col.add', id: B, name: 'B', pos: 'a1' },
  card('c1', A, 'a0'), card('c2', A, 'a0'), card('c3', A, 'a1'), card('d1', B, 'a0'),
]);
const titles = (state: BoardState, col: string) => cardsIn(state, col).map((c) => c.title);
const names = (state: BoardState) => columnsOf(state).map((c) => c.name);

describe('actions', () => {
  it.each([[0, 'new c1 c2 c3'], [1, 'c1 new c2 c3'], [3, 'c1 c2 c3 new'], [undefined, 'c1 c2 c3 new']])('adds a card at %s', (index, expected) => {
    const { ops, id: added } = addCard(board(), A, 'new', index);
    const state = run(board(), ops);
    expect(titles(state, A).join(' ')).toBe(expected);
    expect(state.cards[added]!.title).toBe('new');
  });
  it.each([
    ['c1', 'colA', 1, 'c2 c1 c3', 'd1'], ['c1', 'colA', 2, 'c2 c3 c1', 'd1'], ['c3', 'colA', 0, 'c3 c1 c2', 'd1'],
    ['c3', 'colA', 1, 'c1 c3 c2', 'd1'], ['c2', 'colB', 0, 'c1 c3', 'c2 d1'], ['c2', 'colB', 9, 'c1 c3', 'd1 c2'],
  ])('moves %s to %s at %i', (name, col, index, a, b) => {
    const state = run(board(), moveCard(board(), id(name), id(col), index));
    expect([titles(state, A).join(' '), titles(state, B).join(' ')]).toEqual([a, b]);
  });
  it('produces nothing when nothing would change', () => {
    expect(moveCard(board(), id('c2'), A, 1)).toEqual([]);
    expect(moveCard(board(), id('c3'), A, 9)).toEqual([]);
    expect(moveCard(board(), id('gone'), A, 0)).toEqual([]);
    expect(moveColumn(board(), A, 0)).toEqual([]);
    expect(moveColumn(board(), id('gone'), 0)).toEqual([]);
  });
  it('never puts a card where it cannot be seen', () => {
    const state = run(board(), [{ t: 'col.archive', id: B }]);
    expect(moveCard(state, id('c1'), B, 0)).toEqual([]);
    expect(moveCard(state, id('c1'), id('gone'), 0)).toEqual([]);
    expect(() => addCard(state, B, 'x')).toThrow('no longer possible');
  });
  it('adds and moves columns', () => {
    const three = run(board(), addColumn(board(), 'C').ops);
    expect(names(three)).toEqual(['A', 'B', 'C']);
    expect(names(run(three, moveColumn(three, A, 2)))).toEqual(['B', 'C', 'A']);
    expect(names(run(three, moveColumn(three, A, 1)))).toEqual(['B', 'A', 'C']);
  });
  it.each([['c1', 0, 1, 'c2 c1 c3', 'd1'], ['c1', 0, -1, 'c1 c2 c3', 'd1'], ['c3', 0, 1, 'c1 c2 c3', 'd1'], ['c3', 1, 0, 'c1 c2', 'd1 c3'],
    ['c1', -1, 0, 'c1 c2 c3', 'd1'], ['d1', 1, 0, 'c1 c2 c3', 'd1'], ['gone', 0, 1, 'c1 c2 c3', 'd1']])('nudges %s by %i, %i', (name, dx, dy, a, b) => {
    const state = run(board(), nudgeCard(board(), id(name), dx, dy));
    expect([titles(state, A).join(' '), titles(state, B).join(' ')]).toEqual([a, b]);
  });
  it('nudges columns, and stops at the edges', () => {
    expect(names(run(board(), nudgeColumn(board(), A, 1)))).toEqual(['B', 'A']);
    expect(nudgeColumn(board(), A, -1)).toEqual([]);
    expect(nudgeColumn(board(), B, 1)).toEqual([]);
    expect(nudgeColumn(board(), A, 0)).toEqual([]);
    expect(nudgeColumn(board(), id('gone'), 1)).toEqual([]);
  });
  it('finds where a card is, archived cards aside', () => {
    const state = run(board(), [{ t: 'card.archive', id: id('c1') }]);
    expect(indexInColumn(state, id('c3'))).toBe(1);
    expect(indexInColumn(state, id('c1'))).toBe(-1);
  });
});

describe('undo', () => {
  const after = (before: BoardState, ops: readonly Op[]) => run(before, ops);
  it('takes back moves and archives', () => {
    const before = board();
    const moved = after(before, moveCard(before, id('c1'), B, 0));
    expect(titles(run(moved, undoMoveCard(before, moved, id('c1'))(moved)), A)).toEqual(['c1', 'c2', 'c3']);
    const swapped = after(before, moveColumn(before, A, 1));
    expect(names(run(swapped, undoMoveColumn(before, swapped, A)(swapped)))).toEqual(['A', 'B']);
    const card = after(before, [{ t: 'card.archive', id: id('c1') }]);
    expect(titles(run(card, undoArchiveCard(id('c1'))(card)), A)).toEqual(['c1', 'c2', 'c3']);
    const col = after(before, [{ t: 'col.archive', id: A }]);
    expect(names(run(col, undoArchiveColumn(A)(col)))).toEqual(['A', 'B']);
  });
  it('refuses when somebody changed the same thing since', () => {
    const before = board();
    const moved = after(before, moveCard(before, id('c1'), B, 0));
    const undo = undoMoveCard(before, moved, id('c1'));
    for (const op of [{ t: 'card.archive', id: id('c1') }, { t: 'col.archive', id: A }, { t: 'card.move', id: id('c1'), col: B, pos: 'a5' }] as const) {
      expect(() => undo(after(moved, [op]))).toThrow('no longer possible');
    }
    const swapped = after(before, moveColumn(before, A, 1));
    expect(() => undoMoveColumn(before, swapped, A)(before)).toThrow('no longer possible');
    expect(() => undoArchiveCard(id('c1'))(before)).toThrow('no longer possible');
    expect(() => undoArchiveColumn(A)(before)).toThrow('no longer possible');
  });
});

describe('reuseEqual', () => {
  it('keeps the parts that are the same, and only those', () => {
    const before = board();
    const after = structuredClone(run(before, [{ t: 'card.set', id: id('c1'), title: 'changed' }]));
    const shared = reuseEqual(before, after);
    expect(shared).toEqual(after);
    expect(shared.cards[id('c2')]).toBe(before.cards[id('c2')]);
    expect(shared.cols).toBe(before.cols);
    expect(shared.cards[id('c1')]).not.toBe(before.cards[id('c1')]);
    expect(reuseEqual(before, structuredClone(before))).toBe(before);
  });
  it.each([[[1, 2], [1]], [{ a: 1 }, { b: 1 }], [{ a: 1, b: 2 }, { a: 1 }], [{ a: undefined }, { b: undefined }], [[1], { 0: 1 }], [null, {}], [{}, null], [1, '1']])(
    'does not mix up %j and %j', (before, after) => expect(reuseEqual<unknown>(before, after)).toStrictEqual(after));
});

describe('dates', () => {
  it('uses the day where the user is', () => expect(dayOf(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05'));
  it.each([['2026-12-23', 'overdue'], ['2026-12-24', 'today'], ['2026-12-25', 'later'], ['2027-01-01', 'later']])('%s is %s', (due, status) =>
    expect(dueStatus(due, '2026-12-24')).toBe(status));
  it('shows the year only when it is another one', () => {
    expect(formatDue('2026-12-31', '2026-12-24')).toBe('Dec 31');
    expect(formatDue('2027-01-02', '2026-12-24')).toBe('Jan 2, 2027');
  });
});

describe('session', () => {
  const setup = async () => {
    const { state } = await createBoard('Work');
    const events = { onChange: vi.fn(), onDeleted: vi.fn(), onError: vi.fn() };
    const session = new BoardSession(events);
    await session.open(state.id);
    return { session, ...events, state, col: columnsOf(state)[0]!.id };
  };
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.useRealTimers());

  it('gives each change the result of the one before', async () => {
    const { session, col, onChange } = await setup();
    await Promise.all(['one', 'two', 'three'].map((title) => session.change((s) => addCard(s, col, title).ops)));
    expect(titles(session.state!, col)).toEqual(['one', 'two', 'three']);
    expect(onChange).toHaveBeenCalledTimes(4);
    const [first] = cardsIn(session.state!, col);
    await session.change((s) => addCard(s, col, 'four').ops);
    expect(cardsIn(session.state!, col)[0], 'so that it is not drawn again').toBe(first);
    session.close();
  });
  it('reports a change that fails, and carries on', async () => {
    const { session, col, onError } = await setup();
    expect(await session.change(() => [{ t: 'card.archive', id: id('gone') }])).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(await session.change((s) => addCard(s, col, 'next').ops)).toBe(true);
    expect(await session.change(() => [])).toBe(true);
    session.close();
  });
  it('saves changes in the board they were made for, even when another is opened at once', async () => {
    const { session, state, col } = await setup();
    const second = await createBoard('Second');
    const saved = session.change((s) => addCard(s, col, 'last').ops);
    const opened = session.open(second.state.id);
    const late = session.change((s) => addCard(s, col, 'too late').ops);
    expect(await saved).toBe(true);
    await opened;
    expect(await late).toBe(false);
    expect(titles((await loadBoard(state.id)).state, col)).toEqual(['last']);
    expect(session.state!.name).toBe('Second');
    await expect(session.open('gone')).rejects.toThrow('no longer exists');
    expect(session.state!.name).toBe('Second');
    session.close();
  });
  it('follows other tabs', async () => {
    const { session, state, col, onDeleted } = await setup();
    vi.resetModules();
    const other = await import('../src/storage/boards');
    await other.commit(state.id, [{ t: 'card.add', id: id('x'), col, pos: 'a0', title: 'From another tab' }]);
    await vi.waitFor(() => expect(titles(session.state!, col)).toEqual(['From another tab']));
    await other.deleteBoard(state.id);
    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
    expect(session.state).toBeNull();
    expect(await session.change(() => [{ t: 'board.set', name: 'X' }])).toBe(false);
    session.close();
  });
  it('catches up when asked, for example after the computer wakes up', async () => {
    const { session, state } = await setup();
    await commit(state.id, [{ t: 'board.set', name: 'Changed' }]);
    await session.refresh();
    expect(session.state!.name).toBe('Changed');
    await deleteBoard(state.id);
    await session.refresh();
    expect(session.state).toBeNull();
    session.close();
  });
});

describe('duplicateBoard', () => {
  it('copies everything into an independent board', async () => {
    const { state } = await createBoard('W'.repeat(80));
    await commit(state.id, addCard(state, columnsOf(state)[0]!.id, 'Card').ops);
    const original = await loadBoard(state.id);
    const copy = await duplicateBoard(state.id);
    expect(copy.state).toEqual({ ...original.state, id: copy.state.id, name: `Copy of ${'W'.repeat(72)}` });
    expect(copy.state.id).not.toBe(state.id);
    await commit(copy.state.id, [{ t: 'board.set', name: 'Mine' }]);
    expect((await loadBoard(state.id)).state).toEqual(original.state);
    expect((await listBoards()).map((b) => b.name)).toContain('Mine');
  });
});
