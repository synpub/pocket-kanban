import { NONE, type Filter, type FilterGroup } from '../board/filter';
import { LOCALE, t } from '../i18n';
import type { BoardState, Color, Person } from '../model/types';
import { el } from './dom';
import { icon, type IconName } from './icons';
import { personName } from './names';
import { labelChip, personBadge } from './parts';

export interface Choice {
  readonly id: string;
  readonly name: string;
  readonly icon?: IconName;
  readonly color?: Color;
  readonly person?: Person;
}

const DUE: readonly Choice[] = [
  { id: 'overdue', name: t.filter.overdue, icon: 'alert' }, { id: 'today', name: t.filter.today, icon: 'day' }, { id: 'week', name: t.filter.week, icon: 'week' },
  { id: 'month', name: t.filter.month, icon: 'month' }, { id: NONE, name: t.filter.noDay, icon: 'noDay' },
];
const STATE: readonly Choice[] = [{ id: 'open', name: t.filter.open, icon: 'open' }, { id: 'done', name: t.filter.done, icon: 'done' }];
const NOBODY: Choice = { id: NONE, name: t.filter.nobody, icon: 'nobody' };
const NO_LABEL: Choice = { id: NONE, name: t.filter.noLabel, icon: 'noLabel' };

const sorted = <T extends { readonly name: string }>(items: Readonly<Record<string, T>>): readonly T[] => Object.values(items).toSorted((a, b) => a.name.localeCompare(b.name, LOCALE));

export const choicesOf = ({ people, labels }: BoardState): Readonly<Record<FilterGroup, readonly Choice[]>> => ({
  due: DUE, state: STATE,
  labels: [...sorted(labels).map(({ id, name, color }) => ({ id, name, color })), NO_LABEL],
  people: [...sorted(people).map((person) => ({ id: person.id, name: personName(person), person })), NOBODY],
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
    ...(text ? [{ id: 'text', group: 'text', choice: '', name: t.quote(text), icon: 'search' } as const] : []),
    ...(['due', 'labels', 'people', 'state'] as const).flatMap((group) => all[group].filter(({ id }) => (filter[group] as readonly string[]).includes(id))
      .map((choice) => ({ ...choice, group, choice: choice.id, id: `${group}:${choice.id}` }))),
  ];
}
