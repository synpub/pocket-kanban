import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addCard, addColumn, indexInColumn, moveCard, moveColumn, nudgeCard, nudgeColumn } from '../src/board/actions';
import { dayAfter, dayOf, dayTitle, dueStatus, firstWeekday, formatDay, formatDue, formatMoment, formatTime, monthAfter, monthName, spokenDay, weekdays, weeksOf } from '../src/board/dates';
import { reuseEqual } from '../src/board/reuse';
import { BoardSession } from '../src/board/session';
import type { Op } from '../src/model/schema';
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
  it('are written as the user has chosen', () => {
    const today = '2026-12-24';
    const written = (format: Parameters<typeof formatDay>[1]) => [formatDue('2026-12-31', today, format), formatDue('2027-01-02', today, format), formatDay('2026-12-31', format)];
    expect(written('language')).toEqual(['Dec 31', 'Jan 2, 2027', 'Dec 31, 2026']);
    expect(written('day-first')).toEqual(['31/12', '02/01/2027', '31/12/2026']);
    expect(written('month-first')).toEqual(['12/31', '01/02/2027', '12/31/2026']);
    expect(written('year-first')).toEqual(['2026-12-31', '2027-01-02', '2026-12-31']);
    const at = new Date(2026, 11, 5, 15, 4).getTime();
    expect(formatMoment(at, 'day-first')).toBe('05/12/2026, 15:04');
    expect(formatMoment(at, 'month-first')).toMatch(/^12\/05\/2026, 3:04\sPM$/);
    expect(formatMoment(at, 'year-first')).toBe('2026-12-05, 15:04');
    expect([monthName(today), spokenDay(today)]).toEqual(['December 2026', 'Thursday, December 24, 2026']);
  });
  it('have a name when they are near, and an hour of their own', () => {
    expect(['2026-12-24', '2026-12-23', '2026-12-22', '2026-12-25'].map((day) => dayTitle(day, '2026-12-24'))).toEqual(['Today', 'Yesterday', 'Dec 22, 2026', 'Dec 25, 2026']);
    const at = new Date(2026, 11, 5, 15, 4).getTime();
    expect([formatTime(at, 'day-first'), formatTime(at, 'year-first')]).toEqual(['15:04', '15:04']);
    for (const format of ['language', 'month-first'] as const) expect(formatTime(at, format)).toMatch(/^3:04\sPM$/);
  });
  it('go from a month to another, staying within it', () => {
    expect(['2026-01-31', '2028-01-31', '2026-12-24'].map((day) => monthAfter(day, 1))).toEqual(['2026-02-28', '2028-02-29', '2027-01-24']);
    expect(monthAfter('2026-03-31', -13)).toBe('2025-02-28');
  });
  it('end with the year 9999', () => {
    expect([monthAfter('9999-12-01', 1), dayAfter('9999-12-31', 1), dayAfter('9999-12-30', 1)]).toEqual(['9999-12-31', '9999-12-31', '9999-12-31']);
    const weeks = weeksOf('9999-12-15', 0);
    expect(weeks).toHaveLength(5);
    expect(weeks.at(-1)).toEqual(['9999-12-26', '9999-12-27', '9999-12-28', '9999-12-29', '9999-12-30', '9999-12-31', null]);
  });
  it('are laid out in weeks from the day the user has chosen', () => {
    expect([firstWeekday('monday'), firstWeekday('sunday'), firstWeekday('language')]).toEqual([1, 0, 0]);
    const ends = (first: number) => { const weeks = weeksOf('2026-12-24', first); return [weeks.length, weeks[0]![0], weeks.at(-1)![6]]; };
    expect(ends(1)).toEqual([5, '2026-11-30', '2027-01-03']);
    expect(ends(0)).toEqual([5, '2026-11-29', '2027-01-02']);
    // Exactly four weeks.
    expect(weeksOf('2027-02-10', 1)).toHaveLength(4);
    expect(weekdays(1).map(({ short }) => short).join(' ')).toBe('Mon Tue Wed Thu Fri Sat Sun');
    expect(weekdays(0)[0]).toEqual({ short: 'Sun', name: 'Sunday' });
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
