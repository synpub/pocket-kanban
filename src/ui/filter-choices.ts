import { NONE, type Filter, type FilterGroup } from '../board/filter';
import type { BoardState, Color, Person } from '../model/types';
import { el } from './dom';
import { icon, type IconName } from './icons';
import { labelChip, personBadge } from './parts';

export interface Choice {
  readonly id: string;
  readonly name: string;
  readonly icon?: IconName;
  readonly color?: Color;
  readonly person?: Person;
}

const DUE: readonly Choice[] = [
  { id: 'overdue', name: 'Overdue', icon: 'alert' }, { id: 'today', name: 'Due today', icon: 'day' }, { id: 'week', name: 'Within 7 days', icon: 'week' },
  { id: 'month', name: 'Within 30 days', icon: 'month' }, { id: NONE, name: 'No due date', icon: 'noDay' },
];
const STATE: readonly Choice[] = [{ id: 'open', name: 'Not completed', icon: 'open' }, { id: 'done', name: 'Completed', icon: 'done' }];
const NOBODY: Choice = { id: NONE, name: 'Nobody', icon: 'nobody' };
const NO_LABEL: Choice = { id: NONE, name: 'No label', icon: 'noLabel' };

const sorted = <T extends { readonly name: string }>(items: Readonly<Record<string, T>>): readonly T[] => Object.values(items).toSorted((a, b) => a.name.localeCompare(b.name));

export const choicesOf = ({ people, labels }: BoardState): Readonly<Record<FilterGroup, readonly Choice[]>> => ({
  due: DUE, state: STATE,
  labels: [...sorted(labels).map(({ id, name, color }) => ({ id, name, color })), NO_LABEL],
  people: [...sorted(people).map((person) => ({ id: person.id, name: person.name, person })), NOBODY],
});

/** The same signs as on the cards, so that they are recognized without reading. */
export function faceOf({ name, icon: sign, color, person }: Choice): readonly Node[] {
  if (color) return [labelChip({ name, color })];
  const text = el('span', { class: 'name', text: name });
  if (!person) return [...(sign ? [icon(sign)] : []), text];
  const badge = personBadge(person);
  badge.setAttribute('aria-hidden', 'true');
  return [badge, text];
}

export interface ActiveChoice extends Choice {
  readonly group: FilterGroup | 'text';
  /** In its group: `id` is unique among all of them. */
  readonly choice: string;
}

/** What is on, in the order of the box. */
export function activeChoices(state: BoardState, filter: Filter): readonly ActiveChoice[] {
  const all = choicesOf(state);
  const text = filter.text.trim();
  return [
    ...(text ? [{ id: 'text', group: 'text', choice: '', name: `“${text}”`, icon: 'search' } as const] : []),
    ...(['due', 'labels', 'people', 'state'] as const).flatMap((group) => all[group].filter(({ id }) => (filter[group] as readonly string[]).includes(id))
      .map((choice) => ({ ...choice, group, choice: choice.id, id: `${group}:${choice.id}` }))),
  ];
}
