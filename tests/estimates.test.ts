import { describe, expect, it } from 'vitest';
import { invert } from '../src/history/invert';
import { FIRST_RULES } from '../src/model/limits';
import type { Op } from '../src/model/schema';
import { completeState } from '../src/model/state';
import { parseState } from '../src/model/state-schema';
import type { BoardState, ForecastRules } from '../src/model/types';
import { receive } from '../src/sync/ledger';
import { NO_STACKS } from '../src/sync/stacks';
import { id, rejection, run, sample, USER } from './helpers';

const CARD = id('card');
const TODO = id('todo');
const DONE = id('done');
const estimate = (minutes: unknown): Op => ({ t: 'card.set', id: CARD, estimate: minutes } as Op);
const rules = (change: Partial<Record<keyof ForecastRules, unknown>>): Op => ({ t: 'board.set', forecast: { ...FIRST_RULES, ...change } } as Op);
/** Does it, takes it back, and gives both boards. */
const thereAndBack = (state: BoardState, op: Op): readonly [BoardState, BoardState] => {
  const after = run(state, [op]);
  return [after, run(after, invert(state, op))];
};

describe('the estimate of a card (C-19)', () => {
  it('is in quarters of an hour, up to 40 hours, or none', () => {
    expect(sample().cards[CARD]!.estimate).toBeNull();
    for (const minutes of [15, 30, 480, 2_400, null]) expect(run(sample(), [estimate(minutes)]).cards[CARD]!.estimate).toBe(minutes);
    for (const minutes of [0, 10, 20, -15, 2_415, 30.5, '30']) expect(rejection(sample(), estimate(minutes))).toBe('malformed');
  });

  it('can be there from the beginning', () => {
    const state = run(sample(), [{ t: 'card.add', id: id('new'), col: TODO, pos: 'a5', title: 'New', estimate: 45 }]);
    expect(state.cards[id('new')]!.estimate).toBe(45);
  });

  it('can be undone', () => {
    const [after, back] = thereAndBack(run(sample(), [estimate(60)]), estimate(120));
    expect([after.cards[CARD]!.estimate, back.cards[CARD]!.estimate]).toEqual([120, 60]);
  });
});

describe('the rules of the forecast (C-19)', () => {
  it('begin with half hours, up to 8, on working days from 9 to 17', () => {
    expect(sample().forecast).toEqual({ step: 30, max: 480, estimate: 120, days: [1, 2, 3, 4, 5], from: 540, to: 1_020 });
  });

  it('change together, and only if they make sense', () => {
    const good: readonly Partial<ForecastRules>[] = [{ step: 15 }, { step: 120, max: 120 }, { max: 2_400 }, { estimate: 15 }, { days: [6, 7] }, { from: 0, to: 1_440 }];
    for (const change of good) expect(run(sample(), [rules(change)]).forecast).toEqual({ ...FIRST_RULES, ...change });
    const bad = [
      { step: 0 }, { step: 20 }, { step: 135 }, { max: 2_415 }, { max: 15 }, { estimate: 495 }, { estimate: 0 }, { days: [] }, { days: [0] }, { days: [8] }, { days: [2, 1] },
      { days: [1, 1] }, { from: 1_020 }, { from: 545 }, { to: 1_470 }, { other: 1 },
    ];
    for (const change of bad) expect(rejection(sample(), rules(change)), JSON.stringify(change)).toBe('malformed');
  });

  it('can be undone, and saving them as they are changes nothing', () => {
    expect(invert(sample(), rules({}))).toEqual([]);
    const [after, back] = thereAndBack(sample(), rules({ step: 15, days: [1] }));
    expect(after.forecast.days).toEqual([1]);
    expect(back).toEqual(sample());
  });

  it('can be changed by whoever can edit a shared board, unlike its name', () => {
    const send = (ops: readonly Op[], rights: 'edit' | 'read' | 'admin' = 'edit') =>
      receive({ state: sample(), seq: 0, stacks: NO_STACKS }, { id: id('batch'), kind: 'do', ops: [...ops] }, { author: USER, at: 1, rights, hasContent: () => true });
    expect(send([rules({ step: 15 })]).refused).toEqual([]);
    expect(send([{ ...rules({ step: 15 }), name: 'Mine' } as Op]).refused).toEqual([{ n: 0, why: 'not-allowed' }]);
    expect(send([{ t: 'board.set', name: 'Mine' }]).refused).toEqual([{ n: 0, why: 'not-allowed' }]);
    expect(send([{ t: 'board.set' }]).refused).toEqual([{ n: 0, why: 'not-allowed' }]);
    expect(send([rules({ step: 15 })], 'read').why).toBe('read-only');
  });
});

describe('a column that is not planned (F1-130)', () => {
  const set = (col: string, change: object): Op => ({ t: 'col.set', id: col, ...change });
  const flags = (state: BoardState, col: string): readonly boolean[] => [state.cols[col]!.done, state.cols[col]!.unplanned];

  it('is never one of the completed cards too', () => {
    expect(flags(sample(), TODO)).toEqual([false, false]);
    expect(flags(run(sample(), [set(DONE, { unplanned: true })]), DONE)).toEqual([false, true]);
    expect(flags(run(sample(), [set(TODO, { unplanned: true }), set(TODO, { done: true })]), TODO)).toEqual([true, false]);
    expect(flags(run(sample(), [set(TODO, { unplanned: true }), set(TODO, { done: false })]), TODO)).toEqual([false, true]);
    expect(rejection(sample(), set(TODO, { done: true, unplanned: true }))).toBe('malformed');
    expect(rejection(sample(), { t: 'col.add', id: id('new'), name: 'New', pos: 'a5', done: true, unplanned: true })).toBe('malformed');
    expect(flags(run(sample(), [{ t: 'col.add', id: id('new'), name: 'New', pos: 'a5', unplanned: true }]), id('new'))).toEqual([false, true]);
  });

  it('goes back to what it was', () => {
    const [after, back] = thereAndBack(sample(), set(DONE, { unplanned: true }));
    expect([flags(after, DONE), flags(back, DONE)]).toEqual([[false, true], [true, false]]);
    const ideas = run(sample(), [set(TODO, { unplanned: true })]);
    expect(thereAndBack(ideas, set(TODO, { done: true }))[1]).toEqual(ideas);
    expect(invert(ideas, set(TODO, { unplanned: true }))).toEqual([]);
  });
});

describe('a board from before the estimates', () => {
  const strip = (state: BoardState): unknown => {
    const { forecast: _, ...rest } = structuredClone(state);
    return {
      ...rest,
      cols: Object.fromEntries(Object.entries(rest.cols).map(([key, { unplanned: __, ...col }]) => [key, col])),
      cards: Object.fromEntries(Object.entries(rest.cards).map(([key, { estimate: __, ...card }]) => [key, card])),
    };
  };
  it('gets what it does not have', () => {
    expect(parseState(strip(sample()))).toEqual(sample());
    expect(completeState(strip(sample()) as BoardState)).toEqual(sample());
    const state = sample();
    expect(completeState(state)).toBe(state);
  });
  it('is refused if a column is both things', () => {
    const state = sample();
    expect(parseState({ ...state, cols: { ...state.cols, [DONE]: { ...state.cols[DONE]!, unplanned: true } } })).toBeNull();
    expect(parseState({ ...state, forecast: { ...state.forecast, days: [] } })).toBeNull();
  });
});
