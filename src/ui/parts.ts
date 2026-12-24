import type { Label, Person } from '../model/types';
import { el } from './dom';
import { icon, type IconName } from './icons';

export const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

const initials = ({ name }: Person): string =>
  name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0]!.toUpperCase()).join('');

export const personBadge = (person: Person): HTMLElement =>
  el('span', { class: 'person', text: initials(person), attrs: { title: person.name } });

export function labelChip({ name, color }: Pick<Label, 'name' | 'color'>): HTMLElement {
  const chip = el('span', { class: 'label', text: name });
  chip.dataset.color = color;
  return chip;
}

export const iconButton = (name: IconName, label: string, run: () => void): HTMLButtonElement =>
  el('button', { class: 'icon-button', attrs: { type: 'button', 'aria-label': label, title: label }, on: { click: run } }, icon(name));

export const textButton = (text: string, run: () => void, kind = ''): HTMLButtonElement =>
  el('button', { class: `button ${kind}`.trim(), text, attrs: { type: 'button' }, on: { click: run } });
