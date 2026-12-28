import { dayOf } from '../board/dates';
import { t } from '../i18n';
import { LIMITS } from '../model/limits';
import { progressOf } from '../model/needs';
import { cardsIn, columnsOf } from '../model/select';
import type { BoardState, Card } from '../model/types';
import { settings } from '../settings/settings';
import { CardItem } from './card-item';
import { ColumnItem } from './column-item';
import { isReading } from './access';
import type { BoardCommands } from './commands';
import { Composer } from './composer';
import { adopt, el, isTyping, reconcile } from './dom';
import { Motion } from './motion';
import type { Layout } from './moved';
import { dragCard, dragColumn, followDrags } from './drag';

interface Kept<T> {
  readonly item: T;
  readonly stop: () => void;
}

/** Where a card is on the board: the column, and the index in it. -1 is the column's name. */
interface Place {
  readonly col: number;
  readonly index: number;
}

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

const NEW_COLUMN = '';

/** Draws the board, reusing the elements already there, and handles the keyboard. */
export class BoardView {
  readonly #commands: BoardCommands;
  readonly #columns = new Map<string, Kept<ColumnItem>>();
  readonly #cards = new Map<string, Kept<CardItem>>();
  readonly #composer: Composer;
  readonly element: HTMLElement;
  readonly #motion = new Motion((id) => this.#cards.get(id)?.item.box);
  #layout: Layout = [];
  /** The one card reached by Tab; the arrows go to the others. */
  #current: string | null = null;
  readonly #stop: () => void;

  constructor(readonly board: string, commands: BoardCommands) {
    this.#commands = commands;
    this.#composer = new Composer({
      open: t.column.addColumn, label: t.column.name, add: t.column.addColumnButton, maxLength: LIMITS.name, onAdd: (name) => commands.addColumn(name),
      onLost: (name) => commands.showLostTexts([name]),
    });
    this.#composer.element.classList.add('new-column');
    this.element = el('main', { class: 'board', on: { keydown: (event) => this.#onKey(event), focusin: (event) => this.#onFocus(event) } });
    this.#stop = followDrags(this.element, commands, (id, corner) => this.#motion.dropped(id, corner));
  }

  /** What is being typed at the end of the columns, by their ID. For a new column, it is empty. */
  get texts(): readonly (readonly [string, string])[] {
    return [...[...this.#columns].map(([id, { item }]) => [id, item.composer.draft] as const), [NEW_COLUMN, this.#composer.draft] as const].filter(([, text]) => text);
  }

  set texts(texts: readonly (readonly [string, string])[]) {
    const lost = texts.filter(([id, text]) => {
      const composer = id === NEW_COLUMN ? this.#composer : this.#columns.get(id)?.item.composer;
      composer?.restore(text);
      return !composer;
    });
    if (lost.length) this.#commands.showLostTexts(lost.map(([, text]) => text), 'column');
  }

  /** Nothing can be added any more: gives back what was being typed. */
  takeTexts(): readonly string[] {
    return [...[...this.#columns.values()].map(({ item }) => item.composer.take()), this.#composer.take()].filter(Boolean);
  }

  destroy(): void {
    this.#stop();
    this.#motion.stop();
    const drafts = this.texts.map(([, text]) => text);
    for (const { stop } of [...this.#columns.values(), ...this.#cards.values()]) stop();
    this.element.remove();
    if (drafts.length) this.#commands.showLostTexts(drafts);
  }

  /** Cards that do not `match` the filters are left out, but the others keep their number. */
  render(state: BoardState, matches: (card: Card) => boolean): void {
    const focused = this.element.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const place = focused && this.#placeOf(focused);
    const today = dayOf(new Date());
    const preferences = settings();
    const columns = columnsOf(state);
    const layout = columns.map((col) => {
      const all = cardsIn(state, col.id).map((card, index) => ({ card, number: index + 1 }));
      // Not under the hands of who is writing its title.
      return { col, count: all.length, cards: all.filter(({ card }) => matches(card) || this.#cards.get(card.id)?.item.editing) };
    });
    const before = this.#layout;
    this.#layout = layout.map(({ col, cards }) => ({ id: col.id, cards: cards.map(({ card }) => card.id) }));
    const showMoves = this.#motion.start(before, this.#layout, focused?.closest<HTMLElement>('[data-card]')?.dataset.card ?? null);

    const items = layout.map(({ col }) => this.#keep(this.#columns, col.id, () => new ColumnItem(col, this.#commands), dragColumn));
    const cardElements = layout.map(({ col, cards, count }) => cards.map(({ card, number }) => {
      const view = this.#keep(this.#cards, card.id, () => new CardItem(card.id, this.#commands), dragCard);
      view.update({ card, labels: state.labels, people: state.people, done: col.done, needs: progressOf(state, card), today, settings: preferences }, number, count);
      return view.element;
    }));
    const elements = [...items.map((item) => item.element), this.#composer.element];
    adopt(this.element, elements);
    items.forEach((item, index) => item.adopt(cardElements[index]!));
    items.forEach((item, index) => item.update(columns[index]!, index, columns.length, cardElements[index]!, layout[index]!.count));
    const shown = new Set(columns.map((col) => col.id));
    const lost = [...this.#columns].filter(([id]) => !shown.has(id)).map(([, { item }]) => item.composer.draft).filter(Boolean);
    reconcile(this.element, elements);
    this.#drop(this.#columns, shown);
    this.#drop(this.#cards, new Set(this.#layout.flatMap(({ cards }) => cards)));
    this.#setCurrent(this.#current);
    if (focused) this.#followFocus(focused, place);
    showMoves();
    if (lost.length) this.#commands.showLostTexts(lost, 'column');
  }

  focusOn(id: string): void {
    (this.#cards.get(id)?.item.box ?? this.#columns.get(id)?.item.name)?.focus();
  }

  #keep<T>(kept: Map<string, Kept<T>>, id: string, create: () => T, drag: (item: T, id: string) => () => void): T {
    const known = kept.get(id);
    if (known) return known.item;
    const item = create();
    kept.set(id, { item, stop: drag(item, id) });
    return item;
  }

  #drop<T>(kept: Map<string, Kept<T>>, wanted: ReadonlySet<string>): void {
    for (const [id, { stop }] of kept) {
      if (wanted.has(id)) continue;
      stop();
      kept.delete(id);
    }
  }

  #setCurrent(id: string | null): void {
    const all = this.#layout.flatMap(({ cards }) => cards);
    const next = id !== null && this.#cards.has(id) ? id : all[0] ?? null;
    for (const [card, tabIndex] of [[this.#current, -1], [next, 0]] as const) {
      const box = card !== null && this.#cards.get(card)?.item.box;
      if (box && box.tabIndex !== tabIndex) box.tabIndex = tabIndex;
    }
    this.#current = next;
  }

  #placeOf(element: Element): Place | null {
    const card = element.closest<HTMLElement>('[data-card]')?.dataset.card;
    const column = element.closest<HTMLElement>('[data-column]')?.dataset.column;
    const col = this.#layout.findIndex(({ id }) => id === column);
    return col < 0 ? null : { col, index: card === undefined ? -1 : this.#layout[col]!.cards.indexOf(card) };
  }

  /** Keeps in sight what has the focus. If it was removed, something close to it gets the focus. */
  #followFocus(focused: HTMLElement, place: Place | null): void {
    if (focused.isConnected) {
      const now = this.#placeOf(focused);
      if (now?.col !== place?.col || now?.index !== place?.index) focused.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      // Not a card if the user was typing: the next keys would be commands for it.
    } else if (place) this.#focusAt(isTyping(focused) ? { ...place, index: -1 } : place);
  }

  /** The closest place that exists. */
  #focusAt({ col, index }: Place): void {
    const column = this.#layout[Math.min(col, this.#layout.length - 1)];
    if (!column) return this.#composer.focus();
    const card = index < 0 ? undefined : column.cards[Math.min(index, column.cards.length - 1)];
    const target = card === undefined ? this.#columns.get(column.id)!.item.name : this.#cards.get(card)!.item.box;
    target.focus();
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  #onFocus(event: FocusEvent): void {
    const card = (event.target as Element).closest<HTMLElement>('[data-card]')?.dataset.card;
    if (card !== undefined && card !== this.#current) this.#setCurrent(card);
  }

  #onKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    const onName = target.matches('[data-column-name]');
    if (isTyping(target) || !(onName || target.matches('[data-card]'))) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const place = this.#placeOf(target);
    if (!place) return;
    if (this.#run(event, place, onName ? null : target.dataset.card!)) event.preventDefault();
  }

  /** `card` is null on the name of a column. Tells whether the key did something. */
  #run({ key, shiftKey, repeat }: KeyboardEvent, place: Place, card: string | null): boolean {
    const arrow = ARROWS[key];
    const column = this.#layout[place.col]!;
    if (arrow) {
      const [dx, dy] = arrow;
      if (!shiftKey) this.#go(place, dx, dy);
      else if (isReading()) return false;
      else if (card === null) this.#commands.nudgeColumn(column.id, dx);
      else this.#commands.nudgeCard(card, dx, dy);
      return true;
    }
    if (isReading() && key !== 'Enter') return false;
    // Holding a key down must not archive one card after the other.
    if (repeat) return key === 'Delete' || key === 'Backspace';
    if (key === 'n' || key === 'N') this.#columns.get(column.id)!.item.composer.open();
    else if (card !== null && key === 'Enter') this.#commands.openCard(card);
    else if (card !== null && key === 'F2') this.#cards.get(card)!.item.edit();
    else if (card !== null && (key === 'Delete' || key === 'Backspace')) this.#commands.archiveCard(card);
    else return false;
    return true;
  }

  #go({ col, index }: Place, dx: number, dy: number): void {
    const to = col + dx;
    if (to < 0 || to >= this.#layout.length) return;
    this.#focusAt({ col: to, index: Math.max(-1, index + dy) });
  }
}
