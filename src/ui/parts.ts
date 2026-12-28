import { t } from '../i18n';
import type { Color, Label, Person } from '../model/types';
import { EDITS } from './access';
import { el, type Listeners } from './dom';
import { icon, type IconName } from './icons';
import { personName } from './names';

export const initials = (name: string): string =>
  name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0]!.toUpperCase()).join('');

export const personBadge = (person: Person): HTMLElement =>
  el('span', { class: 'person', text: initials(personName(person)), attrs: { title: personName(person) } });

export function labelChip({ name, color }: Pick<Label, 'name' | 'color'>): HTMLElement {
  const chip = el('span', { class: 'label', text: name });
  chip.dataset.color = color;
  return chip;
}

export function swatch(group: string, color: Color, onChoose: () => void): HTMLInputElement {
  const input = el('input', { class: 'swatch', attrs: { type: 'radio', name: group, value: color, 'aria-label': t.colors[color], title: t.colors[color] }, on: { change: onChoose } });
  input.dataset.color = color;
  return input;
}

/** Hidden from who can only read the board. */
export function onlyToEdit<T extends HTMLElement>(element: T): T {
  element.dataset.edits = EDITS['data-edits'];
  return element;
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

/** A titled piece of a dialog about more than one thing. */
export const part = (title: string, ...body: readonly Node[]): HTMLElement => el('section', { class: 'part', attrs: { 'aria-label': title } }, el('h3', { text: title }), ...body);
export const hint = (text: string): HTMLElement => el('p', { class: 'hint', text });
