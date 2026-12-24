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

const oneOf = (ids: readonly string[], choices: readonly string[]): boolean =>
  !choices.length || (ids.length ? ids.some((id) => choices.includes(id)) : choices.includes(NONE));

function dueMatches(due: string | null, completed: boolean, choices: Filter['due'], today: string): boolean {
  if (!choices.length) return true;
  if (due === null) return choices.includes(NONE);
  const within = (days: number): boolean => due >= today && due <= dayAfter(today, days);
  // What is completed is not late.
  const matches = { overdue: due < today && !completed, today: due === today, week: within(7), month: within(30), [NONE]: false };
  return choices.some((choice) => matches[choice]);
}

/** Tells which cards to show. */
export function matcher(state: BoardState, filter: Filter, today: string): (card: Card) => boolean {
  const { text, people, due, labels, state: states } = currentFilter(state, filter);
  const inText = finds(text);
  return (card) => {
    const completed = state.cols[card.col]?.done ?? false;
    return oneOf(card.people, people) && oneOf(card.labels, labels) && dueMatches(card.due, completed, due, today)
      && (!states.length || states.includes(completed ? 'done' : 'open')) && inText(`${card.title}\n${card.desc}`);
  };
}
