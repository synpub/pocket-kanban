import { describe, expect, it } from 'vitest';
import { erase, logOps } from '../src/history/entry';
import { takeBack } from '../src/history/take-back';
import { dependents, hasCircle, progressOf } from '../src/model/needs';
import { parseOp, type Op } from '../src/model/schema';
import { completeState } from '../src/model/state';
import { parseState } from '../src/model/state-schema';
import type { BoardState } from '../src/model/types';
import { tryApply } from '../src/reducer';
import { makesSpace } from '../src/sync/ledger';
import { assemble, REST } from '../src/sync/pieces';
import { BOARD, ctx, id, rejection, run, sample, USER } from './helpers';

const CARD = id('card');
const need = (from: string, to: string, on = true): Op => ({ t: 'card.need', id: id(from), other: id(to), on });
const place = (card: string, at: { x: number; y: number } | null): Op => ({ t: 'card.place', id: id(card), whiteboard: id('wall'), at });
const cards = (): BoardState => run(sample(), [
  { t: 'card.add', id: id('two'), col: id('todo'), pos: 'a1', title: 'Two' }, { t: 'card.add', id: id('three'), col: id('done'), pos: 'a0', title: 'Three' },
  { t: 'whiteboard.add', id: id('wall'), name: 'Plan', background: 'business-model' },
]);
const info = { board: BOARD, seq: 0, batch: id('batch'), kind: 'do', prev: null } as const;

/** What an action does, and the board after taking it back. */
function thereAndBack(state: BoardState, ...ops: readonly Op[]): { readonly after: BoardState; readonly back: BoardState } {
  const { entries, state: after, refused } = logOps(state, ops, info, ctx());
  expect(refused).toEqual([]);
  const planned = takeBack(after, entries, ctx());
  if (!planned || planned === 'limit') throw new Error('it cannot be taken back');
  return { after, back: run(after, planned.map(({ op }) => op)) };
}

describe('the order of those responsible for a card', () => {
  const state = run(sample(), [{ t: 'card.assign', id: CARD, person: id('luca'), on: true }, { t: 'person.add', id: id('eva'), name: 'Eva' }, { t: 'card.assign', id: CARD, person: id('eva'), on: true }]);
  const people = (board: BoardState): readonly string[] => board.cards[CARD]!.people.map((one) => board.people[one]!.name);
  const assign = (person: string, on: boolean, at?: number): Op => ({ t: 'card.assign', id: CARD, person: id(person), on, ...(at === undefined ? {} : { at }) });

  const order = (person: string, at: number): Op => ({ t: 'card.order', id: CARD, person: id(person), at });

  it.each<[string, Op, string]>([
    ['up', order('eva', 0), 'Eva Anna Luca'], ['down', order('anna', 1), 'Luca Anna Eva'], ['past the end', order('anna', 19), 'Luca Eva Anna'],
  ])('changes, and goes back: %s', (_, op, wanted) => {
    const { after, back } = thereAndBack(state, op);
    expect(people(after).join(' ')).toBe(wanted);
    expect(back).toEqual(state);
  });

  it('is the same after somebody is taken off and comes back', () => {
    expect(thereAndBack(state, assign('anna', false)).back).toEqual(state);
    expect(thereAndBack(state, { t: 'person.remove', id: id('luca') }).back.cards[CARD]!.people).toEqual(state.cards[CARD]!.people);
  });

  it('does not change if who is already there is assigned again', () => {
    expect(run(state, [assign('anna', true), assign('anna', true, 2), order('anna', 0)])).toEqual(state);
    expect(rejection(state, assign('anna', true, 20))).toBe('malformed');
  });

  it('does not bring back who was taken off in the meantime', () => {
    const without = run(state, [assign('luca', false)]);
    expect(rejection(without, order('luca', 0))).toBe('missing');
    expect(rejection(without, order('nobody', 0))).toBe('missing');
    const { entries, state: after } = logOps(state, [order('luca', 0)], info, ctx());
    expect(takeBack(run(after, [assign('luca', false)]), entries, ctx())).toBeNull();
  });

  it('survives a merge', () => {
    const shared = run(state, [{ t: 'person.add', id: USER, name: 'Anna R.' }], ctx({ shared: true }));
    expect(people(run(shared, [{ t: 'person.merge', from: id('anna'), to: USER }]))).toEqual(['Anna R.', 'Luca', 'Eva']);
  });
});

describe('the cards that a card depends on', () => {
  it('are counted when they are in a column for completed cards, archived or not', () => {
    const state = run(cards(), [need('card', 'two'), need('card', 'three')]);
    expect(progressOf(state, state.cards[CARD]!)).toEqual({ done: 1, total: 2 });
    const later = run(state, [{ t: 'card.move', id: id('two'), col: id('done'), pos: 'a1' }, { t: 'card.archive', id: id('three') }]);
    expect(progressOf(later, later.cards[CARD]!)).toEqual({ done: 2, total: 2 });
  });

  it('never make a circle', () => {
    const state = run(cards(), [need('card', 'two'), need('two', 'three')]);
    for (const op of [need('card', 'card'), need('two', 'card'), need('three', 'card')]) expect(rejection(state, op)).toBe('not-allowed');
    expect(run(state, [need('card', 'three')]).cards[CARD]!.needs).toEqual([id('two'), id('three')]);
    // Once it is open again, it can.
    run(state, [need('two', 'three', false), need('three', 'card')]);
    expect(rejection(state, need('card', 'nope'))).toBe('missing');
  });

  it('can be a very long chain', () => {
    const chain = Array.from({ length: 4_000 }, (_, n) => ({ ...cards().cards[CARD]!, id: `c${n}`, needs: n ? [`c${n - 1}`] : [] }));
    const all = Object.fromEntries(chain.map((card) => [card.id, card]));
    expect(hasCircle(all)).toBe(false);
    expect(hasCircle({ ...all, c0: { ...all.c0!, needs: ['c3999'] } })).toBe(true);
  });

  it('can be undone, unless that would now make a circle', () => {
    expect(thereAndBack(cards(), need('card', 'two')).back).toEqual(cards());
    const start = run(cards(), [need('card', 'two')]);
    const { entries, state } = logOps(start, [need('card', 'two', false)], info, ctx());
    expect(takeBack(run(state, [need('two', 'card')]), entries, ctx())).toBeNull();
  });

  it('leave nothing behind when they are deleted forever, not even in the history', () => {
    const { entries, state } = logOps(cards(), [need('card', 'two')], info, ctx());
    expect(entries[0]!.names).toEqual({ card: 'Fix login', other: 'Two' });
    const after = run(state, [{ t: 'card.archive', id: id('two') }, { t: 'card.purge', id: id('two') }]);
    expect(after.cards[CARD]!.needs).toEqual([]);
    expect(erase(entries[0]!, new Set([id('two')]))).toMatchObject({ op: null, undo: [], names: {} });
    const withColumn = run(run(cards(), [need('card', 'three')]), [{ t: 'col.archive', id: id('done') }, { t: 'col.purge', id: id('done') }]);
    expect(withColumn.cards[CARD]!.needs).toEqual([]);
  });

  it('have a limit', () => {
    const many = Array.from({ length: 51 }, (_, n) => `n${n}x`);
    const state = run(cards(), many.map((name): Op => ({ t: 'card.add', id: id(name), col: id('todo'), pos: 'a5', title: name })));
    const full = run(state, many.slice(0, 50).map((name) => need('card', name)));
    expect(rejection(full, need('card', many[50]!))).toBe('limit');
  });
});

describe('a whiteboard', () => {
  it('has the cards where they were put, and gives them back all together', () => {
    const state = run(cards(), [place('card', { x: 10, y: 20 }), place('two', { x: 0, y: 0 })]);
    expect(state.cards[CARD]!.places).toEqual({ [id('wall')]: { x: 10, y: 20 } });
    const { after, back } = thereAndBack(state, { t: 'whiteboard.remove', id: id('wall') });
    expect(Object.values(after.cards).every(({ places }) => !Object.keys(places).length)).toBe(true);
    expect(back).toEqual(state);
  });

  it.each<[string, Op]>([
    ['a move', place('card', { x: 11, y: 20 })], ['going back to the dock', place('card', null)], ['a first place', place('two', { x: 1, y: 1 })],
    ['a new name', { t: 'whiteboard.set', id: id('wall'), name: 'Other' }], ['a new one', { t: 'whiteboard.add', id: id('other'), name: 'Other', background: 'blank' }],
  ])('can go back after %s', (_, op) => {
    const state = run(cards(), [place('card', { x: 10, y: 20 })]);
    const { after, back } = thereAndBack(state, op);
    expect(after).not.toEqual(state);
    expect(back).toEqual(state);
  });

  it('is not taken away by an undo if somebody has put something on it since', () => {
    const { entries, state } = logOps(sample(), [{ t: 'whiteboard.add', id: id('wall'), name: 'Plan', background: 'blank' }], info, ctx());
    expect(takeBack(run(state, [place('card', { x: 0, y: 0 })]), entries, ctx())).toBeNull();
  });

  it('keeps its background, its limits and its edges', () => {
    expect(rejection(cards(), { t: 'whiteboard.set', id: id('wall'), background: 'blank' })).toBe('malformed');
    for (const at of [{ x: 1_461, y: 0 }, { x: 0, y: 861 }, { x: -1, y: 0 }, { x: 0.5, y: 0 }, { x: 0 }]) expect(rejection(cards(), { t: 'card.place', id: CARD, whiteboard: id('wall'), at })).toBe('malformed');
    run(cards(), [place('card', { x: 1_460, y: 860 })]);
    expect(rejection(sample(), place('card', { x: 0, y: 0 }))).toBe('missing');
    const more = Array.from({ length: 19 }, (_, n): Op => ({ t: 'whiteboard.add', id: id(`w${n}x`), name: 'W', background: 'blank' }));
    expect(rejection(run(cards(), more), { t: 'whiteboard.add', id: id('last'), name: 'W', background: 'blank' })).toBe('limit');
    expect(rejection(cards(), { t: 'whiteboard.add', id: id('wall'), name: 'W', background: 'blank' })).toBe('duplicate');
  });

  it('has nothing left of the cards deleted forever', () => {
    const { entries } = logOps(cards(), [place('card', { x: 1, y: 1 })], info, ctx());
    expect(erase(entries[0]!, new Set([CARD]))).toMatchObject({ op: null, names: {} });
    const removed = logOps(run(cards(), [place('card', { x: 1, y: 1 })]), [{ t: 'whiteboard.remove', id: id('wall') }], info, ctx()).entries[0]!;
    expect(erase(removed, new Set([CARD])).undo).toEqual([{ t: 'whiteboard.add', id: id('wall'), name: 'Plan', background: 'business-model' }]);
  });
});

describe('a board from before all this', () => {
  const old = (): BoardState => {
    const { whiteboards: _, ...state } = sample();
    const cardsThen = Object.values(state.cards).map(({ needs: __, places: ___, ...card }) => [card.id, card]);
    return JSON.parse(JSON.stringify({ ...state, cards: Object.fromEntries(cardsThen) })) as BoardState;
  };

  it('gets what it lacks, wherever it comes from', () => {
    expect(completeState(old())).toEqual(sample());
    expect(parseState(old())).toEqual(sample());
    const { cards: inside, ...rest } = old();
    expect(assemble(BOARD, [{ block: REST, text: JSON.stringify(rest) }, { block: 1, text: JSON.stringify(inside) }])).toEqual(sample());
    const now = sample();
    expect(completeState(now)).toBe(now);
  });

  it('is refused if what it has does not hold together', () => {
    const state = run(cards(), [need('card', 'two'), place('card', { x: 1, y: 1 })]);
    const changed = (change: Partial<BoardState['cards'][string]>): unknown => ({ ...state, cards: { ...state.cards, [CARD]: { ...state.cards[CARD]!, ...change } } });
    expect(parseState(state)).toEqual(state);
    expect(parseState(changed({ needs: [id('nope')] }))).toBeNull();
    expect(parseState(changed({ needs: [CARD] }))).toBeNull();
    expect(parseState(changed({ places: { [id('nope')]: { x: 0, y: 0 } } }))).toBeNull();
    expect(parseState(changed({ places: { [id('wall')]: { x: 5_000, y: 0 } } }))).toBeNull();
  });
});

describe('ops made by hand', () => {
  it('cannot give a card and a column the same ID: once deleted forever, the board could no longer be read', () => {
    const X = id('same');
    const [col, card]: readonly Op[] = [{ t: 'col.add', id: X, name: 'X', pos: 'a5' }, { t: 'card.add', id: X, col: X, pos: 'a0', title: 'X' }];
    expect(rejection(run(sample(), [col!]), card!)).toBe('duplicate');
    expect(rejection(run(sample(), [{ ...card!, col: id('todo') } as Op]), col!)).toBe('duplicate');
  });

  it('do not keep anybody waiting, whatever the board', () => {
    const base = cards().cards[CARD]!;
    const needed = Array.from({ length: 50 }, (_, n) => `need${String(n).padStart(8, '0')}`);
    const many = Array.from({ length: 4_950 }, (_, n) => `many${String(n).padStart(8, '0')}`);
    const all = Object.fromEntries([...needed.map((one) => ({ ...base, id: one, needs: [] })), ...many.map((one) => ({ ...base, id: one, needs: needed }))].map((one) => [one.id, one]));
    const state: BoardState = { ...cards(), cards: all };
    const from = performance.now();
    expect(hasCircle(all)).toBe(false);
    expect(dependents(all, needed[0]!).size).toBe(4_950);
    // What is already there does not need to be looked for all around.
    const again: Op = { t: 'card.need', id: many[0]!, other: needed[0]!, on: true };
    for (let n = 0; n < 1_000; n += 1) expect(tryApply(state, again, ctx()).ok).toBe(true);
    expect(performance.now() - from).toBeLessThan(1_500);
  });

  it('cannot put on a whiteboard more notes than it can hold', () => {
    const names = Array.from({ length: 501 }, (_, n) => `n${n}x`);
    const base = cards().cards[CARD]!;
    const placed = names.map((name, n) => ({ ...base, id: id(name), places: n < 500 ? { [id('wall')]: { x: 0, y: 0 } } : {} }));
    const full: BoardState = { ...cards(), cards: Object.fromEntries(placed.map((card) => [card.id, card])) };
    expect(rejection(full, place(names[500]!, { x: 1, y: 1 }))).toBe('limit');
    run(full, [place(names[0]!, { x: 1, y: 1 })]);
    const { entries, state } = logOps(full, [{ t: 'whiteboard.remove', id: id('wall') }], info, ctx());
    expect(takeBack(state, entries, ctx())).toHaveLength(501);
  });

  it('can free space also when there is none left', () => {
    const batch = (...ops: readonly Op[]) => ({ id: id('batch'), kind: 'do', ops }) as const;
    expect(makesSpace(batch({ t: 'whiteboard.remove', id: id('wall') }, need('card', 'two', false), place('card', null)))).toBe(true);
    expect(makesSpace(batch(need('card', 'two')))).toBe(false);
    expect(makesSpace(batch(place('card', { x: 1, y: 1 })))).toBe(false);
  });
});

describe('the color of a card', () => {
  const paint = (color: unknown): Op => ({ t: 'card.set', id: CARD, color }) as Op;

  it('is one of those of the labels, or none, and goes back', () => {
    expect(sample().cards[CARD]!.color).toBeNull();
    const { entries, state } = logOps(sample(), [paint('teal')], info, ctx());
    expect(state.cards[CARD]!.color).toBe('teal');
    expect(takeBack(state, entries, ctx())).toEqual([{ op: paint(null), quiet: false }]);
    expect(parseOp(paint('teal'))).toEqual(paint('teal'));
    expect(parseOp(paint('#fff'))).toBeNull();
    expect(parseState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it('is none on the boards saved before', () => {
    const state = cards();
    const old = { ...state, cards: Object.fromEntries(Object.values(state.cards).map(({ color: _, ...card }) => [card.id, card])) };
    expect(parseState(old)).toEqual(state);
    expect(completeState(old as unknown as BoardState)).toEqual(state);
  });
});
