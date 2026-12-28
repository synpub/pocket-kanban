import { t } from '../i18n';
import type { Progress } from '../model/needs';
import type { Card, Label, Spot } from '../model/types';
import type { BoardCommands } from './commands';
import { el } from './dom';
import { icon } from './icons';

/** What a note without a color or labels looks like. */
const PLAIN = 'yellow';

export interface NoteFace {
  readonly card: Card;
  /** The first one gives the note its color, if the card has none of its own. */
  readonly labels: readonly Label[];
  readonly col: string;
  readonly done: boolean;
  readonly needs: Progress;
  /** Null in the dock. */
  readonly at: Spot | null;
}

const same = (a: NoteFace, b: NoteFace): boolean => a.card === b.card && a.col === b.col && a.done === b.done && a.at === b.at
  && a.needs.done === b.needs.done && a.needs.total === b.needs.total && a.labels.length === b.labels.length && a.labels.every((label, n) => label === b.labels[n]);

/** A card on a whiteboard, or in its dock. The element stays the same when it goes from one to the other. */
export class NoteItem {
  readonly box = el('div', { class: 'note', attrs: { role: 'group', 'aria-roledescription': t.whiteboards.note, tabindex: -1 } });
  #face: NoteFace | null = null;

  constructor(id: string, commands: BoardCommands) {
    this.box.dataset.card = id;
    this.box.addEventListener('click', () => commands.openCard(id));
  }

  /** Null in the dock. */
  get at(): Spot | null {
    return this.#face?.at ?? null;
  }

  /** Over those that have been moved before it. */
  raise(level: number): void {
    this.box.style.setProperty('--level', String(level));
  }

  update(face: NoteFace): void {
    if (this.#face && same(this.#face, face)) return;
    this.#face = face;
    const { card, labels, col, done, needs, at } = face;
    const { box } = this;
    const progress = needs.total ? t.card.needs(needs.done, needs.total) : '';
    box.dataset.color = card.color ?? labels[0]?.color ?? PLAIN;
    box.classList.toggle('done', done);
    box.title = card.title;
    box.setAttribute('aria-label', [card.title, col, ...(done ? [t.needs.completed] : []), ...labels.map(({ name }) => t.card.spokenLabel(name)), ...(progress ? [progress] : []),
      ...(card.color ? [t.card.spokenColor(t.colors[card.color])] : [])].join(', '));
    box.setAttribute('aria-describedby', at ? 'note-help' : 'dock-help');
    box.style.setProperty('--x', String(at?.x ?? 0));
    box.style.setProperty('--y', String(at?.y ?? 0));
    box.replaceChildren(el('p', { class: 'note-title' }, el('span', { text: card.title })), el('div', { class: 'note-info' },
      el('span', { class: 'note-column', attrs: { title: `${t.detail.column} ${col}` } }, el('span', { text: col }), ...(done ? [icon('check')] : [])),
      ...(progress ? [el('span', { class: 'badge needs', attrs: { title: progress } }, icon('needs'), el('span', { text: `${needs.done}/${needs.total}` }))] : [])));
  }
}
