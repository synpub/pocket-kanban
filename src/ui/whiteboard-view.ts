import { nextBox, wheelZoom } from '../board/whiteboards';
import { t } from '../i18n';
import { LIMITS, WHITEBOARD } from '../model/limits';
import { progressOf, type Progress } from '../model/needs';
import { cardsIn, columnsOf } from '../model/select';
import type { BoardState, Card, Spot } from '../model/types';
import { settings } from '../settings/settings';
import { isReading } from './access';
import type { BoardCommands } from './commands';
import { Composer } from './composer';
import { adopt, el, reconcile } from './dom';
import { dragNote, followNotes } from './drag-note';
import { NoteItem } from './note-item';
import { iconButton } from './parts';
import { backgroundOf } from './whiteboard-background';

const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const ZOOM = { min: 0.35, max: 3, step: 1.25 } as const;
/** How far the pointer may go, in pixels, while it zooms around the same point. */
const STILL = 3;
/** As long as the notes take to get to their new place, in the style sheet. */
const GLIDE = 250;
const NO_NEEDS: Progress = { done: 0, total: 0 };

/**
 * How the last zoom left things. The browser rounds where it scrolls to, and cannot scroll what is smaller than the window:
 * zooming again around the same point starts from where it `wanted` to go, or that point would slip away little by little.
 */
interface Zoomed { readonly point: Spot; readonly wanted: Spot; readonly got: Spot }

const isNear = (a: Spot, b: Spot, space: number): boolean => Math.abs(a.x - b.x) <= space && Math.abs(a.y - b.y) <= space;

interface Kept { readonly item: NoteItem; readonly stop: () => void }

/** What a screen reader says once a note has a new place. */
export function spokenPlace({ title, places }: Card, whiteboard: string, fromDock: boolean): string {
  const at = places[whiteboard];
  if (!at) return t.whiteboards.docked(title);
  if (fromDock) return t.whiteboards.placed(title);
  const percent = (value: number, size: number): number => Math.round((value / (size - WHITEBOARD.note)) * 100);
  return t.whiteboards.moved(title, percent(at.x, WHITEBOARD.width), percent(at.y, WHITEBOARD.height));
}

/** The cards of the board as notes, wherever the user puts them (F1-110). Those with no place yet are in the dock. */
export class WhiteboardView {
  readonly element: HTMLElement;
  readonly #commands: BoardCommands;
  readonly #notes = new Map<string, Kept>();
  readonly #count = el('span', { class: 'count' });
  readonly #list = el('div', { class: 'dock-notes' });
  /** Several cards can be written, one after the other: they go in the first column, and wait in the dock. */
  readonly composer: Composer;
  readonly #noColumns = el('p', { class: 'hint', text: t.whiteboards.noColumns });
  readonly #hint = el('p', { class: 'hint' });
  readonly #wall = el('div', { class: 'wall' });
  readonly #scroller = el('div', { class: 'wall-scroller' }, this.#wall);
  /** For screen readers: what can be done with the keys. */
  readonly #noteHelp = el('p', { attrs: { id: 'note-help', hidden: true } });
  readonly #dockHelp = el('p', { attrs: { id: 'dock-help', hidden: true } });
  readonly #sizes = new ResizeObserver(() => this.#applyZoom());
  readonly #stop: () => void;
  #background: SVGSVGElement | null = null;
  /** The one note reached by Tab; the arrows go to the others. */
  #current: string | null = null;
  /** Null is as wide as the window. */
  #zoom: number | null = null;
  /** Dropped there by the user: it is not to be seen coming from where it was. */
  #dropped: string | null = null;
  #still = 0;
  #zoomed: Zoomed | null = null;
  /** The first column. */
  #first = '';
  /** The last note moved goes over the others. */
  #level = 0;

  constructor(readonly id: string, commands: BoardCommands) {
    this.#commands = commands;
    this.#list.dataset.clip = 'list';
    this.#scroller.dataset.clip = 'both';
    this.composer = new Composer({
      open: t.whiteboards.addNote, label: t.card.title, add: t.buttons.add, maxLength: LIMITS.title, onAdd: (title) => commands.addCard(this.#first, title),
      onLost: (title) => commands.showLostTexts([title]),
    });
    const dock = el('section', { class: 'dock', attrs: { 'aria-label': t.whiteboards.dock } },
      el('header', { class: 'dock-head' }, el('h2', { text: t.whiteboards.dock }), this.#count), this.composer.element, this.#noColumns, this.#hint, this.#list);
    const words = t.whiteboards;
    this.element = el('main', { class: 'whiteboard', on: { keydown: (event) => this.#onKey(event), focusin: (event) => this.#onFocus(event) } }, dock,
      el('div', { class: 'wall-frame' }, this.#scroller, el('div', { class: 'zoom', attrs: { role: 'group' } },
        iconButton('minus', words.smaller, () => this.#setZoom(this.#scale / ZOOM.step)), iconButton('plus', words.larger, () => this.#setZoom(this.#scale * ZOOM.step)),
        iconButton('fit', words.fit, () => this.#setZoom(null)))),
      this.#noteHelp, this.#dockHelp);
    this.#stop = followNotes({ scroller: this.#scroller, wall: this.#wall, dock, onDrop: (card, at) => this.#drop(card, at) });
    this.#sizes.observe(this.#scroller);
    // Not passive: the browser would make the whole page larger, and take the buttons out of sight.
    this.element.addEventListener('wheel', (event) => this.#onWheel(event), { passive: false });
  }

  destroy(): void {
    this.#stop();
    this.#sizes.disconnect();
    clearTimeout(this.#still);
    for (const { stop } of this.#notes.values()) stop();
    this.element.remove();
  }

  /** Cards that do not `match` the filters are left out, as those that are archived. */
  render(state: BoardState, matches: (card: Card) => boolean): void {
    const whiteboard = state.whiteboards[this.id]!;
    this.element.setAttribute('aria-label', whiteboard.name);
    this.#noteHelp.textContent = isReading() ? t.org.cardHelp : t.whiteboards.noteHelp;
    this.#dockHelp.textContent = isReading() ? t.org.cardHelp : t.whiteboards.dockHelp;
    this.#background ??= backgroundOf(whiteboard.background);
    const focused = document.activeElement instanceof HTMLElement && this.element.contains(document.activeElement) ? document.activeElement : null;
    const columns = columnsOf(state);
    // A card is always in a column.
    this.#first = columns[0]?.id ?? '';
    this.composer.element.hidden = !columns.length;
    const lost = columns.length ? '' : this.composer.take();
    if (lost) this.#commands.showLostTexts([lost], 'column');
    this.#noColumns.hidden = columns.length > 0 || isReading();
    const all = columns.flatMap((col) => cardsIn(state, col.id));
    const cards = all.filter(matches);
    this.#glide();
    const before = focused?.dataset.card === undefined ? undefined : this.#notes.get(focused.dataset.card)?.item.at;
    for (const card of cards) this.#update(state, card);
    const spot = (card: Card): Spot | undefined => card.places[this.id];
    const docked = cards.filter((card) => !spot(card));
    const placed = cards.filter((card) => spot(card)).toSorted((a, b) => spot(a)!.y - spot(b)!.y || spot(a)!.x - spot(b)!.x);
    this.#fill(docked, placed);
    this.#count.textContent = String(docked.length);
    this.#hint.hidden = docked.length > 0 || !columns.length;
    this.#hint.textContent = all.some((card) => !spot(card)) ? t.whiteboards.dockFiltered : t.whiteboards.dockEmpty;
    this.#setCurrent(this.#current);
    this.#followFocus(focused, before);
  }

  focusOn(card: string): void {
    this.#goTo(card);
  }

  #boxOf(card: string): HTMLElement {
    return this.#notes.get(card)!.item.box;
  }

  #update(state: BoardState, card: Card): void {
    const known = this.#notes.get(card.id);
    const item = known?.item ?? new NoteItem(card.id, this.#commands);
    if (!known) this.#notes.set(card.id, { item, stop: dragNote(item.box, card.id) });
    const col = state.cols[card.col]!;
    const at = card.places[this.id] ?? null;
    if (known && at && at !== item.at) item.raise(this.#level += 1);
    item.update({
      card, col: col.name, done: col.done, labels: card.labels.map((label) => state.labels[label]!), at,
      needs: settings().hidden.includes('needs') ? NO_NEEDS : progressOf(state, card),
    });
  }

  #fill(docked: readonly Card[], placed: readonly Card[]): void {
    const inDock = docked.map(({ id }) => this.#boxOf(id));
    const onWall = [this.#background!, ...placed.map(({ id }) => this.#boxOf(id))];
    // Each takes in its own before the other removes them.
    adopt(this.#list, inDock);
    adopt(this.#wall, onWall);
    reconcile(this.#list, inDock);
    reconcile(this.#wall, onWall);
    const kept = new Set([...docked, ...placed].map(({ id }) => id));
    for (const [id, { stop }] of this.#notes) {
      if (kept.has(id)) continue;
      stop();
      this.#notes.delete(id);
    }
  }

  /** Those moved by an undo, or by somebody else, are seen going. */
  #glide(): void {
    const dropped = this.#dropped;
    this.#dropped = null;
    if (dropped !== null || !settings().animate) return;
    this.#wall.classList.add('gliding');
    clearTimeout(this.#still);
    this.#still = window.setTimeout(() => this.#wall.classList.remove('gliding'), GLIDE);
  }

  #drop(card: string, at: Spot | null): void {
    this.#dropped = card;
    this.#wall.classList.remove('gliding');
    this.#commands.placeNote(card, this.id, at);
  }

  get #scale(): number {
    const fit = this.#scroller.clientWidth / WHITEBOARD.width;
    return Math.min(Math.max(this.#zoom ?? fit, ZOOM.min), ZOOM.max);
  }

  #applyZoom(): void {
    this.#wall.style.setProperty('--z', String(this.#scale));
  }

  /** Pinching on a touchpad is a wheel with Ctrl, even if nobody is holding it. Anything else scrolls. */
  #onWheel(event: WheelEvent): void {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const { left, top } = this.#scroller.getBoundingClientRect();
    const onWall = this.#scroller.contains(event.target as Node);
    this.#setZoom(this.#scale * wheelZoom(event.deltaY, event.deltaMode === WheelEvent.DOM_DELTA_PIXEL), onWall ? { x: event.clientX - left, y: event.clientY - top } : undefined);
  }

  get #scrolled(): Spot {
    return { x: this.#scroller.scrollLeft, y: this.#scroller.scrollTop };
  }

  /** What is at that point of the window on it, or in the middle, stays there. */
  #setZoom(zoom: number | null, at?: Spot): void {
    const { clientWidth, clientHeight } = this.#scroller;
    const point = at ?? { x: clientWidth / 2, y: clientHeight / 2 };
    const last = this.#zoomed;
    const from = last && isNear(last.got, this.#scrolled, 0) && isNear(last.point, point, STILL) ? last.wanted : this.#scrolled;
    const before = this.#scale;
    this.#zoom = zoom === null ? null : Math.min(Math.max(zoom, ZOOM.min), ZOOM.max);
    this.#wall.classList.remove('gliding');
    this.#applyZoom();
    const ratio = this.#scale / before;
    const wanted = { x: (from.x + point.x) * ratio - point.x, y: (from.y + point.y) * ratio - point.y };
    this.#scroller.scrollTo(wanted.x, wanted.y);
    this.#zoomed = zoom === null ? null : { point, wanted, got: this.#scrolled };
  }

  #setCurrent(card: string | null): void {
    const next = card !== null && this.#notes.has(card) ? card : this.element.querySelector<HTMLElement>('[data-card]')?.dataset.card ?? null;
    if (this.#current !== null && this.#current !== next) this.#notes.get(this.#current)?.item.box.setAttribute('tabindex', '-1');
    if (next !== null) this.#boxOf(next).tabIndex = 0;
    this.#current = next;
  }

  /**
   * Some browsers take the focus away from what goes to another place. If the note is gone, another one gets it. It is
   * brought in sight only if it has moved from where it was `before`: the user may be looking at something else.
   */
  #followFocus(focused: HTMLElement | null, before: Spot | null | undefined): void {
    const card = focused?.dataset.card;
    if (card === undefined) return;
    if (this.#notes.has(card)) {
      if (document.activeElement !== focused) focused!.focus({ preventScroll: true });
      const { at } = this.#notes.get(card)!.item;
      if (at?.x !== before?.x || at?.y !== before?.y) this.reveal(card);
    } else if (this.#current !== null) this.#goTo(this.#current);
  }

  #goTo(card: string): void {
    this.#notes.get(card)?.item.box.focus({ preventScroll: true });
    this.reveal(card);
  }

  /** Where the note will be: it may still be on its way there. */
  reveal(card: string): void {
    const item = this.#notes.get(card)?.item;
    if (!item?.at) return item?.box.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const { scrollLeft, scrollTop, clientWidth, clientHeight } = this.#scroller;
    const near = (now: number, room: number, from: number): number => Math.min(Math.max(now, (from + WHITEBOARD.note) * this.#scale - room), from * this.#scale);
    this.#scroller.scrollTo(near(scrollLeft, clientWidth, item.at.x), near(scrollTop, clientHeight, item.at.y));
  }

  #onFocus(event: FocusEvent): void {
    const card = (event.target as HTMLElement).dataset.card;
    if (card !== undefined && card !== this.#current) this.#setCurrent(card);
  }

  #onKey(event: KeyboardEvent): void {
    const card = (event.target as HTMLElement).dataset.card;
    if (card === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.#run(event, card)) event.preventDefault();
  }

  /** Tells whether the key did something. */
  #run({ key, shiftKey, repeat }: KeyboardEvent, card: string): boolean {
    const arrow = ARROWS[key];
    if (arrow && shiftKey) {
      if (isReading()) return false;
      this.#commands.nudgeNote(card, this.id, ...arrow);
    } else if (arrow) {
      const next = nextBox(this.#boxOf(card).getBoundingClientRect(), [...this.#notes].filter(([id]) => id !== card)
        .map(([id, { item }]) => ({ id, box: item.box.getBoundingClientRect() })), ...arrow);
      if (next) this.#goTo(next.id);
    } else if (key.toLowerCase() === 'n' && !repeat && !isReading() && !this.composer.element.hidden) {
      this.composer.open();
    } else if (key === 'Enter' && !repeat) {
      this.#commands.openCard(card);
    } else if ((key === 'Delete' || key === 'Backspace') && !isReading()) {
      if (!repeat) this.#commands.placeNote(card, this.id, null);
    } else {
      return false;
    }
    return true;
  }
}
