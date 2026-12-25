import * as v from 'valibot';
import type { BoardState, Card } from '../model/types';
import { dayAfter } from './dates';

/** Stands for the cards with nobody assigned, without a date, or without labels. */
export const NONE = 'none';
export const DUE_CHOICES = ['overdue', 'today', 'week', 'month', NONE] as const;
export const STATE_CHOICES = ['open', 'done'] as const;

/** Among the choices of a group, one is enough. A group with no choices does not count. */
export interface Filter {
  readonly text: string;
  readonly people: readonly string[];
  readonly due: readonly (typeof DUE_CHOICES)[number][];
  readonly labels: readonly string[];
  readonly state: readonly (typeof STATE_CHOICES)[number][];
}
export type FilterGroup = Exclude<keyof Filter, 'text'>;

export const NO_FILTER: Filter = { text: '', people: [], due: [], labels: [], state: [] };

const FilterSchema = v.strictObject({
  text: v.string(), people: v.array(v.string()), due: v.array(v.picklist(DUE_CHOICES)), labels: v.array(v.string()), state: v.array(v.picklist(STATE_CHOICES)),
});

const keyOf = (board: string): string => `pocket-kanban:filter:${board}`;

/** Filters belong to the tab: they are still there after a reload, and the others do not see them. */
export function savedFilter(board: string): Filter {
  try {
    const result = v.safeParse(FilterSchema, JSON.parse(sessionStorage.getItem(keyOf(board)) ?? 'null'));
    return result.success ? result.output : NO_FILTER;
  } catch {
    return NO_FILTER;
  }
}

export function saveFilter(board: string, filter: Filter): void {
  try {
    if (countFilters(filter)) sessionStorage.setItem(keyOf(board), JSON.stringify(filter));
    else sessionStorage.removeItem(keyOf(board));
  } catch (error) {
    // They still work until the page is reloaded.
    console.warn('[Pocket Kanban]', error);
  }
}

/** How many choices are on. The text counts as one. */
export const countFilters = ({ text, people, due, labels, state }: Filter): number =>
  (text.trim() ? 1 : 0) + people.length + due.length + labels.length + state.length;

export function toggleFilter(filter: Filter, group: FilterGroup, choice: string, on: boolean): Filter {
  const rest = (filter[group] as readonly string[]).filter((other) => other !== choice);
  return { ...filter, [group]: on ? [...rest, choice] : rest };
}

/** Without the labels and the people that are no longer on the board. The same one if nothing is missing. */
export function currentFilter(state: BoardState, filter: Filter): Filter {
  const people = [...new Set(filter.people.map((id) => state.merged[id] ?? id))].filter((id) => id === NONE || state.people[id]);
  const labels = filter.labels.filter((id) => id === NONE || state.labels[id]);
  return people.join() === filter.people.join() && labels.length === filter.labels.length ? filter : { ...filter, people, labels };
}

/** Accents and capitals do not count. */
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const wordsOf = (text: string): readonly string[] => plain(text).split(/\s+/).filter(Boolean);

/** Whether every word is somewhere in the text, in any order. */
export function finds(text: string): (where: string) => boolean {
  const words = wordsOf(text);
  return (where) => {
    if (!words.length) return true;
    const within = plain(where);
    return words.every((word) => within.includes(word));
  };
}

type Choices = Readonly<Record<FilterGroup, readonly string[]>>;
const GROUPS: readonly FilterGroup[] = ['people', 'due', 'labels', 'state'];

/** Tells which choices of each group a card matches. */
function choicesOn(state: BoardState, today: string): (card: Card) => Choices {
  const [week, month] = [dayAfter(today, 7), dayAfter(today, 30)];
  return ({ col, people, labels, due }) => {
    const completed = state.cols[col]?.done ?? false;
    // What is completed is not late.
    const dates = due === null ? [NONE] : due < today ? (completed ? [] : ['overdue'])
      : [...(due === today ? ['today'] : []), ...(due <= week ? ['week'] : []), ...(due <= month ? ['month'] : [])];
    return { people: people.length ? people : [NONE], labels: labels.length ? labels : [NONE], due: dates, state: [completed ? 'done' : 'open'] };
  };
}

const passes = (card: Choices, filter: Filter, except?: FilterGroup): boolean =>
  GROUPS.every((group) => group === except || !filter[group].length || (filter[group] as readonly string[]).some((choice) => card[group].includes(choice)));

const wordsIn = ({ title, desc }: Card): string => `${title}\n${desc}`;

/** Tells which cards to show. */
export function matcher(state: BoardState, filter: Filter, today: string): (card: Card) => boolean {
  const now = currentFilter(state, filter);
  const inText = finds(now.text);
  const choices = choicesOn(state, today);
  return (card) => passes(choices(card), now) && inText(wordsIn(card));
}

export interface FilterCounts {
  readonly shown: number;
  readonly total: number;
  /** How many cards each choice has, given what is on in the other groups. */
  readonly choices: Readonly<Record<FilterGroup, ReadonlyMap<string, number>>>;
}

export function countCards(state: BoardState, filter: Filter, today: string): FilterCounts {
  const now = currentFilter(state, filter);
  const inText = finds(now.text);
  const cards = Object.values(state.cards).filter((card) => !card.archived && !state.cols[card.col]?.archived);
  const found = cards.filter((card) => inText(wordsIn(card))).map(choicesOn(state, today));
  const count = (group: FilterGroup): ReadonlyMap<string, number> => {
    const counts = new Map<string, number>();
    for (const card of found) if (passes(card, now, group)) for (const choice of card[group]) counts.set(choice, (counts.get(choice) ?? 0) + 1);
    return counts;
  };
  return {
    shown: found.filter((card) => passes(card, now)).length, total: cards.length,
    choices: { people: count('people'), due: count('due'), labels: count('labels'), state: count('state') },
  };
}
