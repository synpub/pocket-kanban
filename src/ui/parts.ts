import type { Color, Label, Person } from '../model/types';
import { el, type Listeners } from './dom';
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

export function swatch(group: string, color: Color, onChoose: () => void): HTMLInputElement {
  const input = el('input', { class: 'swatch', attrs: { type: 'radio', name: group, value: color, 'aria-label': color, title: color }, on: { change: onChoose } });
  input.dataset.color = color;
  return input;
}

export const iconButton = (name: IconName, label: string, run: () => void): HTMLButtonElement =>
  el('button', { class: 'icon-button', attrs: { type: 'button', 'aria-label': label, title: label }, on: { click: run } }, icon(name));

export const textButton = (text: string, run: () => void, kind = ''): HTMLButtonElement =>
  el('button', { class: `button ${kind}`.trim(), text, attrs: { type: 'button' }, on: { click: run } });

/** In the bar at the top: where there is no room, only its icon is shown. */
export const toolButton = (name: IconName, text: string, run: () => void): HTMLButtonElement =>
  el('button', { class: 'button quiet tool', attrs: { type: 'button', title: text }, on: { click: run } }, icon(name), el('span', { class: 'tool-text', text }));

/** Not of the `search` type: there Escape also deletes the text, when the user only wants to close the box. */
export const searchField = (label: string, on: Listeners): HTMLInputElement =>
  el('input', { attrs: { type: 'text', role: 'searchbox', placeholder: label, 'aria-label': label, autocomplete: 'off', autofocus: true }, on });
