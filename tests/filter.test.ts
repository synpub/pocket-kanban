import { beforeEach, describe, expect, it, vi } from 'vitest';
import { moveCard, nudgeCard } from '../src/board/actions';
import { dayAfter } from '../src/board/dates';
import { countCards, countFilters, currentFilter, finds, matcher, NO_FILTER, savedFilter, saveFilter, toggleFilter, type Filter } from '../src/board/filter';
import type { Op } from '../src/model/schema';
import { cardsIn } from '../src/model/select';
import type { BoardState } from '../src/model/types';
import { id, run, sample } from './helpers';

const TODAY = '2026-12-24';
const add = (name: string, over: Partial<Extract<Op, { t: 'card.add' }>> = {}): Op =>
  ({ t: 'card.add', id: id(name), col: id('todo'), pos: 'a1', title: name, ...over });
const shown = (state: BoardState, filter: Partial<Filter>): readonly string[] =>
  Object.values(state.cards).filter(matcher(state, { ...NO_FILTER, ...filter }, TODAY)).map((card) => card.title).toSorted();

describe('filters', () => {
  const state = run(sample(), [
    add('late', { due: '2026-12-23' }), add('now', { due: TODAY }), add('soon', { due: '2027-01-23' }), add('far', { due: '2027-01-24' }), add('never'),
    add('past', { due: '2026-12-01', col: id('done') }), add('why', { title: 'Perché no', desc: 'Un caffè al bar' }),
    { t: 'card.assign', id: id('now'), person: id('luca'), on: true },
  ]);

  it('show everything when none is on', () => {
    expect(shown(state, {})).toHaveLength(8);
    expect(shown(state, { text: '  ' })).toHaveLength(8);
  });
  it('find every word, in the title or in the description, whatever the accents and the capitals', () => {
    expect(shown(state, { text: 'CAFFE perche' })).toEqual(['Perché no']);
    expect(shown(state, { text: 'caffè login' })).toEqual([]);
    expect(finds('')('anything')).toBe(true);
  });
  it('look at the due date', () => {
    // What is in a column for completed cards is not late.
    expect(shown(state, { due: ['overdue'] })).toEqual(['late']);
    expect(shown(state, { due: ['today'] })).toEqual(['now']);
    expect(shown(state, { due: ['week'] })).toEqual(['Fix login', 'now']);
    expect(shown(state, { due: ['month'] })).toEqual(['Fix login', 'now', 'soon']);
    expect(shown(state, { due: ['none'] })).toEqual(['Perché no', 'never']);
    expect(dayAfter('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('take any choice in a group, and every group', () => {
    expect(shown(state, { people: [id('anna'), id('luca')] })).toEqual(['Fix login', 'now']);
    expect(shown(state, { people: [id('anna'), id('luca')], labels: ['none'] })).toEqual(['now']);
    expect(shown(state, { people: ['none'], state: ['done'] })).toEqual(['past']);
    expect(shown(state, { labels: [id('bug')], state: ['open'] })).toEqual(['Fix login']);
  });
  it('follow people and labels that are merged or deleted', () => {
    const filter = { ...NO_FILTER, people: [id('anna'), 'none'], labels: [id('bug')] };
    expect(currentFilter(state, filter)).toBe(filter);
    const merged = run(state, [{ t: 'person.merge', from: id('anna'), to: id('luca') }, { t: 'label.remove', id: id('bug') }]);
    expect(currentFilter(merged, filter)).toEqual({ ...NO_FILTER, people: [id('luca'), 'none'], labels: [] });
    expect(shown(merged, { people: [id('anna')] })).toEqual(['Fix login', 'now']);
  });
  it('say how many cards each choice has, given the other groups', () => {
    const count = (filter: Partial<Filter>, on = state) => {
      const { shown: found, total, choices } = countCards(on, { ...NO_FILTER, ...filter }, TODAY);
      return { found, total, due: Object.fromEntries(choices.due), people: choices.people.get('none'), state: Object.fromEntries(choices.state) };
    };
    expect(count({})).toEqual({ found: 8, total: 8, due: { overdue: 1, today: 1, week: 2, month: 3, none: 2 }, people: 6, state: { open: 7, done: 1 } });
    // Its own group does not count: another choice there would add cards, not take them away.
    expect(count({ due: ['today'] })).toEqual({ found: 1, total: 8, due: { overdue: 1, today: 1, week: 2, month: 3, none: 2 }, people: undefined, state: { open: 1 } });
    expect(count({ text: 'caffe' })).toMatchObject({ found: 1, due: { none: 1 } });
    expect(count({}, run(state, [{ t: 'card.archive', id: id('now') }, { t: 'col.archive', id: id('done') }]))).toMatchObject({ found: 6, total: 6 });
  });
  it('are counted, and turned on and off', () => {
    const one = toggleFilter({ ...NO_FILTER, text: 'a b' }, 'due', 'today', true);
    expect(countFilters(one)).toBe(2);
    expect(toggleFilter(one, 'due', 'today', true)).toEqual(one);
    expect(toggleFilter(one, 'due', 'today', false).due).toEqual([]);
  });
});

describe('the filters of a tab', () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
    return () => { vi.unstubAllGlobals(); };
  });

  it('are kept for each board, until they are cleared', () => {
    const filter = { ...NO_FILTER, text: 'x' };
    saveFilter('a', filter);
    expect(savedFilter('a')).toEqual(filter);
    expect(savedFilter('b')).toBe(NO_FILTER);
    saveFilter('a', NO_FILTER);
    expect(kept.size).toBe(0);
  });
  it('are none when what was kept cannot be read, or nothing can be kept', () => {
    for (const text of ['{', '{"text":1}', '{"text":"","people":[],"due":["never"],"labels":[],"state":[]}']) {
      kept.set('pocket-kanban:filter:a', text);
      expect(savedFilter('a')).toBe(NO_FILTER);
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('sessionStorage', undefined);
    expect(savedFilter('a')).toBe(NO_FILTER);
    saveFilter('a', { ...NO_FILTER, text: 'x' });
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('moving a card among those shown', () => {
  // Capital letters are shown.
  const names = ['A', 'h1', 'B', 'h2', 'C', 'h3'];
  const state = run(sample(), names.map((name, n) => add(name, { col: id('done'), pos: `a${n}` })));
  const isShown = ({ title }: { readonly title: string }): boolean => title === title.toUpperCase();
  const after = (ops: readonly Op[], col = 'done'): string => cardsIn(run(state, ops), id(col)).map((card) => card.title).join(' ');

  it('takes one step past the next one shown', () => {
    expect(after(nudgeCard(state, id('A'), 0, 1, isShown))).toBe('h1 B A h2 C h3');
    expect(after(nudgeCard(state, id('C'), 0, -1, isShown))).toBe('A h1 C B h2 h3');
    // It is already the last of those shown.
    expect(nudgeCard(state, id('C'), 0, 1, isShown)).toEqual([]);
    expect(nudgeCard(state, id('A'), 0, -1, isShown)).toEqual([]);
  });
  it('lands next to the one it is dropped by', () => {
    expect(after(moveCard(state, id('A'), id('done'), 2, isShown))).toBe('h1 B h2 C A h3');
    expect(after(moveCard(state, id('C'), id('done'), 0, isShown))).toBe('C A h1 B h2 h3');
    expect(moveCard(state, id('B'), id('done'), 1, isShown)).toEqual([]);
    expect(after(moveCard(state, id('card'), id('done'), 1, isShown))).toBe('A h1 Fix login B h2 C h3');
    expect(after(moveCard(state, id('card'), id('done'), 3, isShown))).toBe('A h1 B h2 C Fix login h3');
    expect(after(moveCard(state, id('card'), id('done'), 0, () => false))).toBe('A h1 B h2 C h3 Fix login');
  });
  it('goes to the very end when asked to', () => {
    expect(after(moveCard(state, id('A'), id('done'), Infinity, isShown))).toBe('h1 B h2 C h3 A');
    expect(moveCard(state, id('h3'), id('done'), Infinity, isShown)).toEqual([]);
  });
});
