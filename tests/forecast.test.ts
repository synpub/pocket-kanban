import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { duration, LONGEST, nearest, offered, STEPS } from '../src/board/estimates';
import { axisOf, type Tick } from '../src/board/forecast-axis';
import { formatPlanned } from '../src/board/dates';
import { forecast, type Forecast, type Planned } from '../src/board/forecast';
import { momentOf, WorkTime, type Moment } from '../src/board/work-time';
import { FIRST_RULES } from '../src/model/limits';
import type { Op } from '../src/model/schema';
import { emptyState } from '../src/model/state';
import type { BoardState } from '../src/model/types';
import { BOARD, id, run } from './helpers';

/** A Monday. */
const MONDAY = '2027-01-04';
const at = (day: string, hour: number, minute = 0): Moment => ({ day, minute: hour * 60 + minute });
const NOW = at(MONDAY, 9);
const byName = (a: string, b: string): number => (a < b ? -1 : 1);
const plan = (state: BoardState, now = NOW): Forecast => forecast(state, now, byName);

const board = (ops: readonly Op[]): BoardState => run(emptyState(BOARD), [
  { t: 'col.add', id: id('ideas'), name: 'Ideas', pos: 'a0', unplanned: true }, { t: 'col.add', id: id('todo'), name: 'To do', pos: 'a1' },
  { t: 'col.add', id: id('doing'), name: 'Doing', pos: 'a2' }, { t: 'col.add', id: id('done'), name: 'Done', pos: 'a3', done: true },
  { t: 'person.add', id: id('anna'), name: 'Anna' }, { t: 'person.add', id: id('luca'), name: 'Luca' }, ...ops,
]);
interface Wanted { readonly col?: string; readonly for?: string; readonly hours?: number; readonly due?: string; readonly needs?: readonly string[] }
let last = 0;
/** One under the other, in the order in which they are written. */
const card = (name: string, { col = 'todo', hours, due, needs = [], ...rest }: Wanted = {}): readonly Op[] => [
  { t: 'card.add', id: id(name), col: id(col), pos: `a${String.fromCharCode(97 + (last += 1) % 26)}`, title: name, ...(hours ? { estimate: hours * 60 } : {}), ...(due ? { due } : {}) },
  ...(rest.for ? rest.for.split('+').map((person): Op => ({ t: 'card.assign', id: id(name), person: id(person), on: true })) : []),
  ...needs.map((other): Op => ({ t: 'card.need', id: id(name), other: id(other), on: true })),
];
const cards = (...all: readonly (readonly Op[])[]): BoardState => { last = 0; return board(all.flat()); };
/** Who does what, and from which hour to which, counting from the beginning. */
const told = ({ groups }: Forecast): Readonly<Record<string, readonly string[]>> => Object.fromEntries(groups.map((group) =>
  [group.person?.replace(/0+$/, '') ?? 'nobody', group.cards.map((one) => `${one.card.title} ${one.start / 60}-${one.end / 60}`)]));
const planned = (state: BoardState, name: string, now = NOW): Planned => plan(state, now).groups.flatMap((group) => group.cards).find((one) => one.card.id === id(name))!;

describe('who does what, and when', () => {
  it('goes on together for different people, and one card at a time for each', () => {
    expect(told(plan(cards(card('a', { for: 'anna', hours: 3 }), card('b', { for: 'anna', hours: 1 }), card('c', { for: 'luca', hours: 2 }), card('d')))))
      .toEqual({ anna: ['a 0-3', 'b 3-4'], luca: ['c 0-2'], nobody: ['d 0-2'] });
  });

  it('begins with the columns on the right, and in each with what is higher up', () => {
    expect(told(plan(cards(card('a'), card('b'), card('c', { col: 'doing' }), card('d', { col: 'doing' }))))).toEqual({ nobody: ['c 0-2', 'd 2-4', 'a 4-6', 'b 6-8'] });
  });

  it('is up to the first person of a card', () => {
    expect(told(plan(cards(card('a', { for: 'luca+anna' }), card('b', { for: 'anna' }))))).toEqual({ anna: ['b 0-2'], luca: ['a 0-2'] });
  });

  it('leaves out what is completed, archived or not planned', () => {
    const state = run(cards(card('a', { col: 'done' }), card('b', { col: 'ideas' }), card('c'), card('d')), [{ t: 'card.archive', id: id('c') }]);
    expect(told(plan(state))).toEqual({ nobody: ['d 0-2'] });
    expect(plan(state).unplanned).toBe(1);
    expect(planned(state, 'd')).toMatchObject({ guessed: true, due: null, late: 0 });
  });

  it('uses the estimate of the board for the cards without one', () => {
    const state = run(cards(card('a'), card('b', { hours: 1 })), [{ t: 'board.set', forecast: { ...FIRST_RULES, days: [...FIRST_RULES.days], estimate: 240 } }]);
    expect(told(plan(state))).toEqual({ nobody: ['a 0-4', 'b 4-5'] });
    expect([planned(state, 'a').guessed, planned(state, 'b').guessed]).toEqual([true, false]);
  });

  it('has nothing to say about an empty board', () => {
    expect(plan(cards())).toMatchObject({ groups: [], end: 0, unplanned: 0 });
  });
});

describe('the dependencies in the forecast (F1-124)', () => {
  it('come first, whoever they belong to', () => {
    expect(told(plan(cards(card('b', { for: 'luca', hours: 3 }), card('a', { for: 'anna', needs: ['b'] }))))).toEqual({ anna: ['a 3-5'], luca: ['b 0-3'] });
  });

  it('come first also when they are lower in the same queue', () => {
    expect(told(plan(cards(card('b'), card('a', { col: 'doing', needs: ['b'] }))))).toEqual({ nobody: ['b 0-2', 'a 2-4'] });
  });

  it('leave time for the next card that can begin', () => {
    const state = cards(card('long', { for: 'luca', hours: 3 }), card('waits', { for: 'anna', needs: ['long'] }), card('free', { for: 'anna', hours: 4 }), card('after', { for: 'anna', hours: 1 }));
    expect(told(plan(state)).anna).toEqual(['free 0-4', 'waits 4-6', 'after 6-7']);
  });

  it('are all waited for, and nobody works in the meantime if nothing else can begin', () => {
    const state = cards(card('one', { for: 'luca', hours: 1 }), card('two', { for: 'luca', hours: 2 }), card('last', { for: 'anna', needs: ['one', 'two'] }));
    expect(told(plan(state)).anna).toEqual(['last 3-5']);
  });

  it('that are completed hold up nobody, and those that nobody has planned are only told', () => {
    const state = run(cards(card('ok', { col: 'done' }), card('idea', { col: 'ideas' }), card('gone'), card('a', { needs: ['ok', 'idea', 'gone'] })), [{ t: 'card.archive', id: id('gone') }]);
    expect(planned(state, 'a')).toMatchObject({ start: 0, missing: [{ title: 'idea' }, { title: 'gone' }] });
  });
});

describe('due dates in the forecast (F1-126)', () => {
  const late = (due: string, hours = 8, now = NOW): number => planned(cards(card('a', { due, hours })), 'a', now).late / 60;
  it('are at the end of the work of that day', () => {
    expect([late(MONDAY), late('2027-01-05')]).toEqual([0, 0]);
    expect(late(MONDAY, 8, at(MONDAY, 12))).toBe(3);
    expect(planned(cards(card('a', { due: MONDAY })), 'a').due).toBe(480);
  });
  it('count the working days that have already gone by', () => {
    expect(late('2027-01-01')).toBe(8);
    // A Saturday, and the Friday before it.
    expect([late('2027-01-02'), late('2026-12-31')]).toEqual([8, 16]);
  });
  it('do not change the order', () => {
    expect(told(plan(cards(card('a'), card('b', { due: MONDAY }))))).toEqual({ nobody: ['a 0-2', 'b 2-4'] });
  });
});

describe('the working time', () => {
  const time = (now: Moment, over: Partial<typeof FIRST_RULES> = {}): WorkTime => new WorkTime({ ...FIRST_RULES, ...over }, now);
  it('begins now, at the next quarter of an hour, or when work begins again', () => {
    const begins = (now: Moment): readonly [string, number] => { const work = time(now); return [work.first, work.start]; };
    expect(begins(at(MONDAY, 7))).toEqual([MONDAY, 0]);
    expect(begins(at(MONDAY, 10, 1))).toEqual([MONDAY, 75]);
    expect(begins(at(MONDAY, 16, 45))).toEqual([MONDAY, 465]);
    expect(begins(at(MONDAY, 16, 50))).toEqual(['2027-01-05', 0]);
    expect(begins(at('2027-01-08', 18))).toEqual(['2027-01-11', 0]);
    expect(begins(at('2027-01-09', 10))).toEqual(['2027-01-11', 0]);
  });
  it('jumps over nights and days off', () => {
    const friday = time(at('2027-01-08', 9));
    expect(friday.startAt(480)).toEqual(at('2027-01-11', 9));
    expect(friday.endAt(480)).toEqual(at('2027-01-08', 17));
    expect(friday.endAt(510)).toEqual(at('2027-01-11', 9, 30));
    expect([0, 1, 5, 6].map((n) => friday.dayAt(n))).toEqual(['2027-01-08', '2027-01-11', '2027-01-15', '2027-01-18']);
  });
  it('can be only one day a week, or all of them, day and night', () => {
    expect([0, 1, 2].map((n) => time(NOW, { days: [3] as never }).dayAt(n))).toEqual(['2027-01-06', '2027-01-13', '2027-01-20']);
    const always = time(NOW, { days: [1, 2, 3, 4, 5, 6, 7] as never, from: 0 as never, to: 1_440 as never });
    expect(always.endAt(always.start + 1_440)).toEqual(at('2027-01-05', 9));
  });
  it('agrees with itself, whatever the working days are', () => {
    const days = fc.subarray([1, 2, 3, 4, 5, 6, 7], { minLength: 1 });
    fc.assert(fc.property(days, fc.integer({ min: 0, max: 700 }), fc.integer({ min: 0, max: 1_439 }), fc.integer({ min: 0, max: 60 }), (some, day, minute, n) => {
      const work = time({ day: new Date(Date.UTC(2027, 0, 1 + day)).toISOString().slice(0, 10), minute }, { days: some as never });
      const found = work.dayAt(n);
      expect(some).toContain(new Date(`${found}T00:00:00Z`).getUTCDay() || 7);
      expect(work.endOf(found)).toBe((n + 1) * work.length);
      if (n) expect(work.dayAt(n - 1) < found).toBe(true);
    }));
  });
  it('is that of the clock of the user', () => expect(momentOf(new Date(2027, 0, 4, 9, 7))).toEqual(at(MONDAY, 9, 7)));
});

describe('any forecast', () => {
  const names = Array.from({ length: 12 }, (_, n) => `c${n}x`);
  const wanted = fc.array(fc.record({
    col: fc.constantFrom('todo', 'doing', 'done', 'ideas'), for: fc.constantFrom(undefined, 'anna', 'luca', 'luca+anna'), hours: fc.constantFrom(undefined, 0.5, 1, 8),
    needs: fc.array(fc.nat(11), { maxLength: 3 }),
  }), { minLength: 1, maxLength: 12 });
  it('has each card once, after those it depends on, and nobody does two things together', () => {
    fc.assert(fc.property(wanted, (all) => {
      // Only on those before it, so that there is no circle.
      const state = cards(...all.map(({ needs, ...rest }, n) => card(names[n]!, { ...rest, needs: [...new Set(needs)].filter((other) => other < n).map((other) => names[other]!) } as Wanted)));
      const { groups } = plan(state);
      const every = groups.flatMap((group) => group.cards);
      const ends = new Map(every.map((one) => [one.card.id, one.end]));
      expect(every.map((one) => one.card.id).sort()).toEqual(Object.values(state.cards).filter(({ col }) => col === id('todo') || col === id('doing')).map((one) => one.id).sort());
      for (const one of every) for (const need of one.card.needs) expect(one.start).toBeGreaterThanOrEqual(ends.get(need) ?? 0);
      for (const group of groups) group.cards.forEach((one, n) => { if (n) expect(one.start).toBeGreaterThanOrEqual(group.cards[n - 1]!.end); });
    }));
  });

  it('of 1,000 cards takes less than 100 ms (F1-129)', () => {
    const one = Object.values(cards(card('a', { due: '2027-02-01' })).cards)[0]!;
    const many = Object.fromEntries(Array.from({ length: 1_000 }, (_, n) => {
      const key = `k${String(n).padStart(11, '0')}`;
      return [key, { ...one, id: key, pos: `a${key}`, people: n % 3 ? [id(n % 3 === 1 ? 'anna' : 'luca')] : [], needs: n % 5 && n > 5 ? [`k${String(n - 5).padStart(11, '0')}`] : [] }];
    }));
    const state = { ...cards(), cards: many };
    plan(state);
    const before = performance.now();
    expect(plan(state).groups.flatMap((group) => group.cards)).toHaveLength(1_000);
    expect(performance.now() - before).toBeLessThan(100);
  });
});

describe('what is written over the bars', () => {
  const told = (ticks: readonly Tick[]): readonly string[] => ticks.map(({ at, length, text }) => `${text} ${at / 60}+${length / 60}`);
  const thursday = new WorkTime(FIRST_RULES, at('2027-01-28', 9));
  it('are the days, with their hours', () => {
    const { top, bottom } = axisOf(thursday, 'hours', 0, 1, '2027-01-28');
    expect(told(top)).toEqual(['Thu Jan 28 0+8', 'Fri Jan 29 8+8']);
    expect([bottom.length, told(bottom)[0], told(bottom).at(-1)]).toEqual([16, '9:00 AM 0+1', '4:00 PM 15+1']);
  });
  it('end with half an hour, if so does the day', () => {
    const short = new WorkTime({ ...FIRST_RULES, to: 690 }, at('2027-01-28', 9));
    expect(told(axisOf(short, 'hours', 0, 0, '2027-01-28').bottom)).toEqual(['9:00 AM 0+1', '10:00 AM 1+1', '11:00 AM 2+0.5']);
  });
  it('are the months, with their days or their weeks', () => {
    const { top, bottom } = axisOf(thursday, 'days', 0, 2, '2027-01-28');
    expect(told(top)).toEqual(['January 2027 0+16', 'February 2027 16+8']);
    expect(told(bottom)).toEqual(['Thu 28 0+8', 'Fri 29 8+8', 'Mon 1 16+8']);
    expect(told(axisOf(thursday, 'weeks', 0, 7, '2027-01-28').bottom)).toEqual(['Jan 28 0+16', 'Feb 1 16+40', 'Feb 8 56+8']);
  });
  it('are told in full to whoever does not see them', () => expect(formatPlanned(MONDAY, 570, MONDAY)).toBe('Mon Jan 4, 9:30 AM'));
  it('do not take the end of a day for its beginning', () => expect([formatPlanned(MONDAY, 0, MONDAY), formatPlanned(MONDAY, 1440, MONDAY)]).toEqual(['Mon Jan 4, 12:00 AM', 'Mon Jan 4, 24:00']));
});

describe('the estimates offered', () => {
  it('are the multiples of the step, and the longest one', () => {
    expect(offered(FIRST_RULES)).toHaveLength(16);
    expect(offered({ step: 45, max: 120 })).toEqual([45, 90, 120]);
    expect(offered({ step: 30, max: 30 })).toEqual([30]);
    expect(STEPS).toEqual([15, 30, 45, 60, 75, 90, 105, 120]);
    expect([LONGEST[0], LONGEST.at(-1)]).toEqual([15, 2_400]);
    expect(LONGEST).toContain(480);
  });
  it('have one that is the nearest', () => expect([nearest(120, [45, 90, 135]), nearest(5, [30, 60]), nearest(45, [30, 60])]).toEqual([135, 30, 30]));
  it('are told in hours, or in days of work', () => {
    expect([duration(30), duration(90), duration(480)]).toEqual(['30m', '1h 30m', '8h']);
    expect(duration(1_110, 'narrow', 480)).toBe('2d 2h 30m');
    expect(duration(90, 'long')).toBe('1 hour 30 minutes');
  });
});
