import { dueStatus, formatDue } from '../board/dates';
import { duration } from '../board/estimates';
import { t } from '../i18n';
import { LIMITS } from '../model/limits';
import type { Progress } from '../model/needs';
import type { BoardState, Card } from '../model/types';
import type { CardPart, Settings } from '../settings/settings';
import { EDITS, isReading } from './access';
import type { BoardCommands } from './commands';
import { el } from './dom';
import { editor } from './editor';
import { icon, type IconName } from './icons';
import { personName } from './names';
import { labelChip, personBadge } from './parts';

/** Everything a card's face depends on: if none of it changed, there is nothing to draw. */
interface Face {
  readonly card: Card;
  readonly labels: BoardState['labels'];
  readonly people: BoardState['people'];
  readonly done: boolean;
  /** Of the cards that it depends on. */
  readonly needs: Progress;
  readonly today: string;
  readonly settings: Settings;
}

const same = (a: Face, b: Face): boolean =>
  a.card === b.card && a.labels === b.labels && a.people === b.people && a.done === b.done && a.needs.done === b.needs.done && a.needs.total === b.needs.total && a.today === b.today && a.settings === b.settings;

const NO_NEEDS: Progress = { done: 0, total: 0 };

/** Without what the user does not want to see on the cards. */
function visible(face: Face): Face {
  const { card, settings: { hidden } } = face;
  const only = <T>(part: CardPart, items: readonly T[]): readonly T[] => (hidden.includes(part) ? [] : items);
  return { ...face, needs: hidden.includes('needs') ? NO_NEEDS : face.needs, card: {
    ...card, due: hidden.includes('due') ? null : card.due, estimate: hidden.includes('estimate') ? null : card.estimate, labels: only('labels', card.labels), people: only('people', card.people),
    checks: only('checks', card.checks), comments: only('comments', card.comments), files: only('files', card.files),
  } };
}

const badge = (kind: string, name: IconName, text: string, label: string): HTMLElement =>
  el('span', { class: `badge ${kind}`, attrs: { title: label } }, icon(name), el('span', { text }));

function badges({ card, done, today, needs }: Face): readonly HTMLElement[] {
  const list: HTMLElement[] = [];
  if (card.due) {
    const status = done ? 'met' : dueStatus(card.due, today);
    const label = { met: t.card.due, overdue: t.card.overdue, today: t.card.dueToday, later: t.card.due }[status];
    list.push(badge(status, 'clock', formatDue(card.due, today), label));
  }
  if (card.estimate !== null) list.push(badge('estimate', 'hourglass', duration(card.estimate), t.card.estimate(duration(card.estimate, 'long'))));
  if (card.checks.length) {
    const ticked = card.checks.filter((item) => item.done).length;
    list.push(badge('checks', 'check', `${ticked}/${card.checks.length}`, t.card.checks(ticked, card.checks.length)));
  }
  if (needs.total) list.push(badge('needs', 'needs', `${needs.done}/${needs.total}`, t.card.needs(needs.done, needs.total)));
  if (card.comments.length) list.push(badge('comments', 'comment', String(card.comments.length), t.card.comments(card.comments.length)));
  if (card.files.length) list.push(badge('files', 'file', String(card.files.length), t.card.files(card.files.length)));
  return list;
}

/** What a screen reader says when the card is selected. */
function spokenFace(face: Face): string {
  const { card, labels, people, done, today } = face;
  return [
    card.title,
    ...card.labels.map((id) => t.card.spokenLabel(labels[id]!.name)),
    ...(card.due ? [t.card.spokenDue(formatDue(card.due, today), !done && dueStatus(card.due, today) === 'overdue')] : []),
    ...(card.people.length ? [t.card.spokenPeople(t.list(card.people.map((id) => personName(people[id]!))))] : []),
    ...badges({ ...face, card: { ...card, due: null } }).map((item) => item.title),
    ...(card.color ? [t.card.spokenColor(t.colors[card.color])] : []),
  ].join(', ');
}

/** A card on the board. The element stays the same for as long as the card is on it. */
export class CardItem {
  readonly box = el('div', { class: 'card', attrs: { role: 'group', 'aria-roledescription': t.card.role, 'aria-describedby': 'card-help', tabindex: -1 } });
  readonly element = el('li', {}, this.box);
  readonly #id: string;
  readonly #commands: BoardCommands;
  /** Its place in the column. Kept apart from the face, as it changes also when only the others move. */
  readonly #number = el('span', { class: 'number', attrs: { title: t.card.place } });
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
    const place = t.card.spokenPlace(number, total);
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
    if (this.#editing || !face || isReading()) return;
    this.#editing = true;
    const area = editor({
      value: face.card.title,
      text,
      label: t.card.title,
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
    if (card.color) this.box.dataset.color = card.color;
    else delete this.box.dataset.color;
    this.#describe(face);
    this.box.replaceChildren(
      ...(card.labels.length ? [el('div', { class: 'labels' }, ...card.labels.map((id) => labelChip(labels[id]!)))] : []),
      el('div', { class: 'card-head' }, ...(settings.hidden.includes('number') ? [] : [this.#number]), el('p', { class: 'card-title', text: card.title })),
      ...(info.length || faces.length ? [el('div', { class: 'card-info' }, ...info, el('span', { class: 'people' }, ...faces))] : []),
      el('div', { class: 'card-buttons', attrs: EDITS },
        button('edit', t.card.editTitle, () => this.edit()),
        button('archive', t.archiving.button, () => this.#commands.archiveCard(this.#id))),
    );
  }
}
