import { dueStatus, formatDue } from '../board/dates';
import { LIMITS } from '../model/limits';
import type { BoardState, Card } from '../model/types';
import type { CardPart, Settings } from '../settings/settings';
import type { BoardCommands } from './commands';
import { el } from './dom';
import { editor } from './editor';
import { icon, type IconName } from './icons';
import { labelChip, personBadge, plural } from './parts';

/** Everything a card's face depends on: if none of it changed, there is nothing to draw. */
interface Face {
  readonly card: Card;
  readonly labels: BoardState['labels'];
  readonly people: BoardState['people'];
  readonly done: boolean;
  readonly today: string;
  readonly settings: Settings;
}

const same = (a: Face, b: Face): boolean =>
  a.card === b.card && a.labels === b.labels && a.people === b.people && a.done === b.done && a.today === b.today && a.settings === b.settings;

/** Without what the user does not want to see on the cards. */
function visible(face: Face): Face {
  const { card, settings: { hidden } } = face;
  const only = <T>(part: CardPart, items: readonly T[]): readonly T[] => (hidden.includes(part) ? [] : items);
  return { ...face, card: {
    ...card, due: hidden.includes('due') ? null : card.due, labels: only('labels', card.labels), people: only('people', card.people),
    checks: only('checks', card.checks), comments: only('comments', card.comments), files: only('files', card.files),
  } };
}

const badge = (kind: string, name: IconName, text: string, label: string): HTMLElement =>
  el('span', { class: `badge ${kind}`, attrs: { title: label } }, icon(name), el('span', { text }));

function badges({ card, done, today }: Face): readonly HTMLElement[] {
  const list: HTMLElement[] = [];
  if (card.due) {
    const status = done ? 'met' : dueStatus(card.due, today);
    const label = { met: 'Due date', overdue: 'Overdue', today: 'Due today', later: 'Due date' }[status];
    list.push(badge(status, 'clock', formatDue(card.due, today), label));
  }
  if (card.checks.length) {
    const ticked = card.checks.filter((item) => item.done).length;
    list.push(badge('checks', 'check', `${ticked}/${card.checks.length}`, `${ticked} of ${plural(card.checks.length, 'item')} done`));
  }
  if (card.comments.length) list.push(badge('comments', 'comment', String(card.comments.length), plural(card.comments.length, 'comment')));
  if (card.files.length) list.push(badge('files', 'file', String(card.files.length), plural(card.files.length, 'file')));
  return list;
}

/** What a screen reader says when the card is selected. */
function spokenFace(face: Face): string {
  const { card, labels, people, done, today } = face;
  return [
    card.title,
    ...card.labels.map((id) => `label ${labels[id]!.name}`),
    ...(card.due ? [`${!done && dueStatus(card.due, today) === 'overdue' ? 'overdue' : 'due'} ${formatDue(card.due, today)}`] : []),
    ...(card.people.length ? [`assigned to ${card.people.map((id) => people[id]!.name).join(', ')}`] : []),
    ...badges({ ...face, card: { ...card, due: null } }).map((item) => item.title),
  ].join(', ');
}

/** A card on the board. The element stays the same for as long as the card is on it. */
export class CardItem {
  readonly box = el('div', { class: 'card', attrs: { role: 'group', 'aria-roledescription': 'card', 'aria-describedby': 'card-help', tabindex: -1 } });
  readonly element = el('li', {}, this.box);
  readonly #id: string;
  readonly #commands: BoardCommands;
  /** Its place in the column. Kept apart from the face, as it changes also when only the others move. */
  readonly #number = el('span', { class: 'number', attrs: { title: 'Its place in the column' } });
  #place = '';
  #face: Face | null = null;
  #editing = false;

  constructor(id: string, commands: BoardCommands) {
    this.#id = id;
    this.#commands = commands;
    this.box.dataset.card = id;
    this.box.addEventListener('click', (event) => {
      if (!this.#editing && !(event.target as Element).closest('button')) commands.openCard(id);
    });
  }

  get editing(): boolean {
    return this.#editing;
  }

  update(face: Face, number: number, total: number): void {
    this.#number.textContent = String(number);
    const place = `number ${number} of ${total}`;
    const moved = place !== this.#place;
    this.#place = place;
    if (moved && this.#face) this.#describe(this.#face);
    if (this.#face && same(this.#face, face)) return;
    this.#face = face;
    // The new face is drawn when the editor closes: nobody loses what they are typing.
    if (!this.#editing) this.#draw(face);
  }

  /** `text` is what could not be saved, to try again. */
  edit(text?: string): void {
    const face = this.#face;
    if (this.#editing || !face) return;
    this.#editing = true;
    const area = editor({
      value: face.card.title,
      text,
      label: 'Card title',
      maxLength: LIMITS.title,
      onDone: (title) => {
        const hadFocus = this.box.contains(document.activeElement);
        this.#editing = false;
        this.#draw(this.#face!);
        if (hadFocus) this.box.focus();
        if (title) void this.#commands.renameCard(this.#id, title).then((saved) => { if (!saved && this.box.isConnected) this.edit(title); });
      },
    });
    this.box.replaceChildren(area);
    area.select();
    area.focus();
  }

  #describe(face: Face): void {
    this.box.setAttribute('aria-label', `${spokenFace(visible(face))}, ${this.#place}`);
  }

  #draw(face: Face): void {
    const { card, labels, people, done, settings } = visible(face);
    const button = (name: IconName, label: string, run: () => void): HTMLElement =>
      el('button', { class: 'icon-button', attrs: { type: 'button', tabindex: -1, 'aria-label': `${label}: ${card.title}`, title: label }, on: { click: run } }, icon(name));
    const info = badges(visible(face));
    const faces = card.people.map((id) => personBadge(people[id]!));
    this.box.classList.toggle('done', done);
    this.#describe(face);
    this.box.replaceChildren(
      ...(card.labels.length ? [el('div', { class: 'labels' }, ...card.labels.map((id) => labelChip(labels[id]!)))] : []),
      el('div', { class: 'card-head' }, ...(settings.hidden.includes('number') ? [] : [this.#number]), el('p', { class: 'card-title', text: card.title })),
      ...(info.length || faces.length ? [el('div', { class: 'card-info' }, ...info, el('span', { class: 'people' }, ...faces))] : []),
      el('div', { class: 'card-buttons' },
        button('edit', 'Edit title', () => this.edit()),
        button('archive', 'Archive', () => this.#commands.archiveCard(this.#id))),
    );
  }
}
