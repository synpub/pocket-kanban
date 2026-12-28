import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { moveCard } from '../src/board/actions';
import { canUndo, erase, eraseNames, joinTexts, logOps, type ActionInfo, type LoggedOp } from '../src/history/entry';
import { invert } from '../src/history/invert';
import { takeBack as takeBackOrNot } from '../src/history/take-back';
import { isUser, type Op } from '../src/model/schema';
import { emptyState } from '../src/model/state';
import type { BoardState, Card } from '../src/model/types';
import { apply, tryApply } from '../src/reducer';
import { anyOp, byType, context, history } from './arbitraries';
import { BOARD, ctx, deepFreeze, id, run, sample, SHA, USER } from './helpers';

/** There is always room, except in the test about it. */
function takeBack(...args: Parameters<typeof takeBackOrNot>): Exclude<ReturnType<typeof takeBackOrNot>, 'limit'> {
  const planned = takeBackOrNot(...args);
  if (planned === 'limit') throw new Error('no room');
  return planned;
}

const CARD = id('card');
const info = (over: Partial<ActionInfo> = {}): ActionInfo => ({ board: BOARD, seq: 0, batch: 'batch', kind: 'do', prev: null, ...over });
const act = (state: BoardState, ops: readonly Op[], over = {}, at = 1000) => logOps(deepFreeze(state), ops, info(over), ctx({ at }));

/** The order of these is not what undo promises. What a deleted comment was is kept on purpose. */
function essence(state: BoardState): unknown {
  const sorted = <T>(items: readonly T[]): readonly T[] => items.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  const card = ({ deletedComments: _, ...rest }: Card) => ({
    ...rest, labels: sorted(rest.labels), people: sorted(rest.people), checklists: sorted(rest.checklists), checks: sorted(rest.checks),
    files: sorted(rest.files), comments: sorted(rest.comments.map(({ editedAt: __, mentions: ___, ...comment }) => comment)),
  });
  return { ...state, cards: Object.fromEntries(Object.entries(state.cards).toSorted().map(([key, value]) => [key, card(value)])) };
}
/** What is undone by archiving is still there, but not on the board. */
const withoutNew = (state: BoardState, before: BoardState): BoardState => ({
  ...state, cards: Object.fromEntries(Object.entries(state.cards).filter(([key, card]) => before.cards[key] || !card.archived)),
  cols: Object.fromEntries(Object.entries(state.cols).filter(([key, col]) => before.cols[key] || !col.archived)),
});

/** What cannot be undone. */
const FOREVER: readonly string[] = ['card.purge', 'col.purge', 'person.merge', 'person.erase'];

describe('the inverse of an op', () => {
  it('brings back the board, and its own inverse the change, whatever happened before', async () => {
    const undone = new Set<string>();
    await fc.assert(fc.property(history, anyOp, context, (steps, op, at) => {
      const before = steps.reduce((state, [step, when]) => apply(state, step, when), emptyState(BOARD));
      const result = tryApply(before, op, at);
      if (!result.ok || FOREVER.includes(result.op.t)) return;
      // Those with an account are up to the server, which takes nothing back.
      if ('id' in result.op && isUser(result.op.id)) return;
      // Without a name there is no going back.
      if (result.op.t === 'board.set' && !before.name) return;
      // To or from where nobody sees it, which cannot be done from the board, and undo refuses.
      if (result.op.t === 'card.move' && [result.op.col, before.cards[result.op.id]!.col].some((col) => before.cols[col]!.archived)) return;
      const { entries } = logOps(before, [result.op], info(), at);
      const back = takeBack(result.state, entries, at);
      expect(back).not.toBeNull();
      const undo = logOps(result.state, back!, info({ kind: 'undo' }), at);
      expect(essence(withoutNew(undo.state, before))).toEqual(essence(before));
      if (canUndo(entries)) undone.add(result.op.t);
      const redo = takeBack(undo.state, undo.entries, at);
      expect(redo).not.toBeNull();
      expect(essence(logOps(undo.state, redo!, info({ kind: 'redo' }), at).state)).toEqual(essence(result.state));
    }), { numRuns: 3000, seed: 7 });
    expect(Object.keys(byType).filter((type) => !FOREVER.includes(type) && !undone.has(type))).toEqual([]);
  });
  it('is none for a change that changes nothing', () => {
    const state = sample();
    for (const op of [
      { t: 'card.set', id: CARD, title: 'Fix login' }, { t: 'card.move', id: CARD, col: id('todo'), pos: 'a0' }, { t: 'card.restore', id: CARD },
      { t: 'card.label', id: CARD, label: id('bug'), on: true }, { t: 'col.restore', id: id('todo') }, { t: 'board.set', name: 'Work', description: '' },
    ] as const satisfies readonly Op[]) expect(invert(state, op)).toEqual([]);
  });
  it('gives back only what was changed', () => {
    expect(invert(sample(), { t: 'card.set', id: CARD, title: 'New', desc: 'Steps' })).toEqual([{ t: 'card.set', id: CARD, title: 'Fix login' }]);
    expect(invert(sample(), { t: 'board.set', description: 'New', name: 'Work' })).toEqual([{ t: 'board.set', description: '' }]);
    expect(invert(sample(), { t: 'board.set', color: 'red' })).toEqual([{ t: 'board.set', color: null }]);
    expect(invert(sample(), { t: 'board.set', color: null })).toEqual([]);
  });
});

describe('the log', () => {
  it('keeps the names from then', () => {
    const { entries } = act(sample(), [
      { t: 'card.move', id: CARD, col: id('done'), pos: 'a0' }, { t: 'card.set', id: CARD, title: 'Later' }, { t: 'label.remove', id: id('bug') },
      { t: 'check.set', card: CARD, id: id('step'), done: true }, { t: 'file.remove', card: CARD, id: id('shot') },
    ]);
    expect(entries.map((entry) => entry.names)).toEqual([
      { card: 'Fix login', col: 'Done', from: 'To do' }, { card: 'Fix login' }, { label: 'Bug' },
      { card: 'Later', item: 'Write a test', list: 'Plan' }, { card: 'Later', file: 'shot.png' },
    ]);
    expect(entries.map((entry) => entry.cards)).toEqual([1, 2, 3, 4, 5].map((seq) => [[BOARD, CARD, seq]]));
    expect(entries.map((entry) => entry.sha)).toEqual([undefined, undefined, undefined, undefined, SHA]);
  });
  it('does not tell what only makes room', () => {
    // Two cards in the same place: putting one between them moves the other too.
    const state = run(sample(), ['a', 'b', 'c'].map((name): Op => ({ t: 'card.add', id: id(name), col: id('done'), pos: 'a1', title: name })));
    const ops = moveCard(state, CARD, id('done'), 1);
    expect(ops.length).toBeGreaterThan(1);
    const { entries, state: after } = act(state, ops);
    expect(entries.map((entry) => entry.quiet)).toEqual([...ops.slice(1).map(() => true), false]);
    const undo = logOps(after, takeBack(after, entries, ctx())!, info({ kind: 'undo' }), ctx());
    expect(undo.entries.map((entry) => entry.quiet)).toEqual([false, ...ops.slice(1).map(() => true)]);
    expect(essence(undo.state)).toEqual(essence(state));
  });
  it('skips what is not valid, and says which and why', () => {
    const { entries, refused } = act(sample(), [{ t: 'card.archive', id: id('gone') }, { t: 'card.archive', id: CARD }]);
    expect(refused).toEqual([{ n: 0, why: 'missing' }]);
    expect(entries).toMatchObject([{ seq: 1, op: { t: 'card.archive', id: CARD } }]);
  });
  it('forgets the name of a person who left, wherever it is', () => {
    const server = ctx({ shared: true });
    const people = logOps(sample(), [{ t: 'person.add', id: USER, name: 'Eva Verdi' }, { t: 'person.set', id: USER, name: 'Eva Neri', nickname: 'Eva'.toLowerCase() }], info(), server);
    const { entries } = act(people.state, [{ t: 'card.assign', id: CARD, person: USER, on: true }, { t: 'card.assign', id: CARD, person: id('luca'), on: true }]);
    const left = [...people.entries, ...entries].map((entry) => eraseNames(entry, new Set([USER])));
    expect(JSON.stringify(left)).not.toMatch(/Eva/i);
    expect(left[3]).toBe(entries[1]);
  });
  it('tells a checklist that comes back once, not each of its items', () => {
    const { entries, state } = act(sample(), [{ t: 'list.remove', card: CARD, id: id('list') }]);
    const back = takeBack(state, entries, ctx())!;
    expect(back.map(({ op, quiet }) => [op.t, quiet])).toEqual([['list.add', false], ['check.add', true]]);
  });
});

describe('taking back', () => {
  const later = (ops: readonly Op[], since: readonly Op[]) => {
    const { entries, state } = act(sample(), ops);
    return takeBack(run(state, since), entries, ctx());
  };
  it.each<[string, Op, Op]>([
    ['title', { t: 'card.set', id: CARD, title: 'Mine' }, { t: 'card.set', id: CARD, title: 'Theirs' }],
    ['move', { t: 'card.move', id: CARD, col: id('done'), pos: 'a0' }, { t: 'card.move', id: CARD, col: id('done'), pos: 'a5' }],
    ['column it came from', { t: 'card.move', id: CARD, col: id('done'), pos: 'a0' }, { t: 'col.archive', id: id('todo') }],
    ['archive', { t: 'card.archive', id: CARD }, { t: 'card.restore', id: CARD }],
    ['comment', { t: 'comment.set', card: CARD, id: id('note'), text: 'Mine' }, { t: 'comment.set', card: CARD, id: id('note'), text: 'Theirs' }],
    ['new label', { t: 'label.add', id: id('new'), name: 'New', color: 'red' }, { t: 'card.label', id: CARD, label: id('new'), on: true }],
    ['new person', { t: 'person.add', id: id('eva'), name: 'Eva' }, { t: 'card.assign', id: CARD, person: id('eva'), on: true }],
    ['new checklist', { t: 'list.add', card: CARD, id: id('new'), name: 'New', pos: 'a1' }, { t: 'check.add', card: CARD, list: id('new'), id: id('x'), text: 'x', pos: 'a0' }],
    ['removed item', { t: 'check.remove', card: CARD, id: id('step') }, { t: 'list.remove', card: CARD, id: id('list') }],
  ])('refuses if somebody changed it since: %s', (_, mine, theirs) => {
    expect(later([mine], [])).not.toBeNull();
    expect(later([mine], [theirs])).toBeNull();
  });
  it('does not mind changes to something else', () => {
    expect(later([{ t: 'card.set', id: CARD, title: 'Mine' }], [{ t: 'card.set', id: CARD, desc: 'Theirs' }, { t: 'card.archive', id: CARD }])).toHaveLength(1);
  });
  it('says when there is no room', () => {
    const { entries, state } = act(sample(), [{ t: 'comment.remove', card: CARD, id: id('note') }]);
    const full = run(state, Array.from({ length: 500 }, (_, n): Op => ({ t: 'comment.add', card: CARD, id: id(`n${n}x`), text: 'x' })));
    expect(() => takeBack(full, entries, ctx())).toThrow('no room');
  });
});

describe('a text that saves itself', () => {
  const save = (state: BoardState, desc: string, seq: number, at: number, over = {}) => act(state, [{ t: 'card.set', id: CARD, desc }], { seq, prev: seq || null, ...over }, at);
  it('is one action, while it is being written', () => {
    const first = save(sample(), 'One', 0, 1000);
    const second = save(first.state, 'One two', 1, 61_000);
    const { hidden, entry } = joinTexts(first.entries, second.entries)!;
    expect(hidden).toMatchObject({ seq: 1, quiet: true, cards: [], op: { desc: 'One' } });
    expect(entry).toMatchObject({ seq: 2, quiet: false, prev: null, op: { desc: 'One two' }, undo: [{ t: 'card.set', id: CARD, desc: 'Steps' }] });
    expect(run(second.state, takeBack(second.state, [entry], ctx())!.map(({ op }) => op)).cards[CARD]!.desc).toBe('Steps');
  });
  it('is nothing at all if it ends as it was', () => {
    const first = save(sample(), 'One', 0, 1000);
    const { entry } = joinTexts(first.entries, save(first.state, 'Steps', 1, 2000).entries)!;
    expect(entry).toMatchObject({ quiet: true, undo: [] });
    expect(canUndo([entry])).toBe(false);
  });
  it('is another action after a while, for another text, by another person, or after an undo', () => {
    const first = save(sample(), 'One', 0, 1000);
    const next = (over: Partial<LoggedOp>) => [{ ...save(first.state, 'Two', 1, 2000).entries[0]!, ...over }];
    expect(joinTexts(first.entries, next({}))).not.toBeNull();
    for (const over of [{ at: 1000 + 5 * 60_000 + 1 }, { author: USER }, { kind: 'undo' as const }]) expect(joinTexts(first.entries, next(over))).toBeNull();
    expect(joinTexts(first.entries, act(first.state, [{ t: 'card.set', id: CARD, title: 'New' }], { seq: 1 }).entries)).toBeNull();
    expect(joinTexts(first.entries, act(first.state, [{ t: 'card.set', id: CARD, due: null }], { seq: 1 }).entries)).toBeNull();
    expect(joinTexts([], first.entries)).toBeNull();
  });
});

describe('deleting forever', () => {
  const other = id('other');
  const { entries } = act(sample(), [
    { t: 'card.add', id: other, col: id('todo'), pos: 'a1', title: 'Other' }, { t: 'card.label', id: other, label: id('bug'), on: true },
    { t: 'card.set', id: CARD, desc: 'Secret' }, { t: 'file.remove', card: CARD, id: id('shot') }, { t: 'card.move', id: other, col: id('done'), pos: 'a0' },
    { t: 'label.remove', id: id('bug') }, { t: 'card.archive', id: CARD }, { t: 'card.purge', id: CARD },
  ]);
  it('leaves nothing of a card in the log, except that it was deleted', () => {
    const left = entries.map((entry) => erase(entry, new Set([CARD])));
    expect(JSON.stringify(left.slice(0, -1))).not.toMatch(/Secret|Fix login|Steps|shot|card0000/);
    expect(left.map((entry) => entry.op?.t ?? null)).toEqual(['card.add', 'card.label', null, null, 'card.move', 'label.remove', null, 'card.purge']);
    expect(left.at(-1)).toMatchObject({ names: {}, undo: [] });
    expect(left[0]).toBe(entries[0]);
    expect(left[5]!.undo).toEqual([{ t: 'label.add', id: id('bug'), name: 'Bug', color: 'red' }, { t: 'card.label', id: other, label: id('bug'), on: true }]);
    expect(canUndo([left[2]!])).toBe(false);
  });
  it('does not go back through a column that is gone, nor names it for the cards added there', () => {
    const { entries: moves } = act(sample(), [
      { t: 'col.add', id: id('gone'), name: 'Secret', pos: 'a5' }, { t: 'card.add', id: other, col: id('gone'), pos: 'a1', title: 'Other' },
      { t: 'card.move', id: other, col: id('todo'), pos: 'a1' }, { t: 'card.move', id: CARD, col: id('gone'), pos: 'a0' }, { t: 'card.move', id: CARD, col: id('done'), pos: 'a0' },
    ]);
    const left = moves.map((entry) => erase(entry, new Set([id('gone')])));
    expect(JSON.stringify(left)).not.toContain('Secret');
    expect(left.map((entry) => canUndo([entry]))).toEqual([false, false, false, false, false]);
  });
  it('forgets the name of a column, also for the cards that have left it', () => {
    const left = erase(entries[4]!, new Set([id('todo')]));
    expect(left).toMatchObject({ names: { card: 'Other', col: 'Done' }, undo: [] });
    expect(left.names.from).toBeUndefined();
    expect(erase(entries[4]!, new Set([id('done')])).names).toEqual({ card: 'Other', from: 'To do' });
  });
});
