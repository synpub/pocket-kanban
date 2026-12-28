import { settings } from '../settings/settings';
import { movedCards, type Layout } from './moved';

const DURATION = 220;
const EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const HIGHLIGHT = 900;
/** A drop that changed nothing is not the start of the next move. */
const DROP_LASTS = 1000;

interface Point { readonly left: number; readonly top: number }
interface CardPlace extends Point { readonly list: Element; readonly inList: Point; readonly seen: boolean }
interface Flight { readonly ghost: HTMLElement | null; readonly land: () => void }

const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** A copy of the card, above everything: a column cuts what goes out of it. */
function ghostOf(box: HTMLElement): HTMLElement {
  const ghost = box.cloneNode(true) as HTMLElement;
  for (const name of ghost.getAttributeNames()) if (name !== 'class' && name !== 'data-color') ghost.removeAttribute(name);
  ghost.classList.replace('card', 'ghost');
  ghost.inert = true;
  ghost.ariaHidden = 'true';
  return ghost;
}

/** Shows where the cards go when their order changes. The board itself is up to date at once: this is only what the eyes see. */
export class Motion {
  readonly #boxOf: (id: string) => HTMLElement | undefined;
  readonly #flights = new Map<string, Flight>();
  #dropped: (Point & { readonly id: string; readonly at: number }) | null = null;

  constructor(boxOf: (id: string) => HTMLElement | undefined) {
    this.#boxOf = boxOf;
  }

  /** The card starts from where the user leaves it, not from where it was. */
  dropped(id: string, { left, top }: Point): void {
    this.#dropped = { id, left, top, at: performance.now() };
  }

  /** To call before the elements move. What it returns, after. `selected` is the card with the focus. */
  start(before: Layout, after: Layout, selected: string | null): () => void {
    const old = new Map(before.map(({ id, cards }) => [id, cards]));
    const changed = new Set(after.filter(({ id, cards }) => old.get(id)?.join() !== cards.join()).map(({ id }) => id));
    const gone = before.filter(({ id }) => !after.some((col) => col.id === id)).map(({ id }) => id);
    if (!before.length || (!changed.size && !gone.length)) {
      // Only the columns moved: what is flying would land where they were.
      if (before.some(({ id }, n) => id !== after[n]?.id)) this.stop();
      return () => undefined;
    }
    const last = this.#dropped && performance.now() - this.#dropped.at < DROP_LASTS ? this.#dropped : null;
    const moved = movedCards(before, after, last?.id ?? selected);
    // Another tab may have moved something else first.
    const drop = last && moved.has(last.id) ? last : null;
    if (drop) this.#dropped = null;
    if (lessMotion.matches || !settings().animate) return () => { for (const id of moved) this.#highlight(id); };
    const ids = new Set([...before.filter(({ id }) => changed.has(id) || gone.includes(id)).flatMap(({ cards }) => cards), ...this.#flights.keys()]);
    const places = new Map(this.#places(ids));
    const from = drop && places.get(drop.id);
    if (drop && from) places.set(drop.id, { ...from, left: drop.left, top: drop.top, inList: { left: drop.left - from.left + from.inList.left, top: drop.top - from.top + from.inList.top }, seen: true });
    // Before anything moves: until they land, the lists they are in cannot scroll.
    this.stop();
    return () => {
      this.#fly(places, new Map(this.#places(places.keys())), moved);
    };
  }

  stop(): void {
    for (const { land } of [...this.#flights.values()]) land();
  }

  #places(ids: Iterable<string>): (readonly [string, CardPlace])[] {
    const lists = new Map<Element, DOMRect>();
    return [...ids].flatMap((id) => {
      const box = this.#boxOf(id);
      const list = box?.isConnected ? box.closest('.cards') : null;
      if (!box || !list) return [];
      const around = lists.get(list) ?? list.getBoundingClientRect();
      lists.set(list, around);
      const { left, top, bottom } = (this.#flights.get(id)?.ghost ?? box).getBoundingClientRect();
      const inList = { left: left - around.left, top: top - around.top };
      return [[id, { left, top, list, inList, seen: bottom > around.top && top < around.bottom }] as const];
    });
  }

  #fly(before: ReadonlyMap<string, CardPlace>, after: ReadonlyMap<string, CardPlace>, moved: ReadonlySet<string>): void {
    const flights = [...after].flatMap(([id, to]) => {
      const from = before.get(id)!;
      if (!from.seen && !to.seen) return [];
      const same = from.list === to.list;
      // Within a column, the column itself may have moved.
      const [x, y] = same ? [from.inList.left - to.inList.left, from.inList.top - to.inList.top] : [from.left - to.left, from.top - to.top];
      return Math.abs(x) + Math.abs(y) < 1 ? [] : [{ id, to, same, x, y }];
    });
    // All measured, before anything is changed.
    const roomy = [...new Set(flights.map(({ to }) => to.list))].filter((list) => list.scrollHeight <= list.clientHeight);
    for (const { id, to, same, x, y } of flights) {
      const box = this.#boxOf(id)!;
      const start = { transform: `translate(${x}px, ${y}px)`, zIndex: moved.has(id) ? 2 : 1 };
      if (same) this.#launch(id, null, [box.animate([start, { transform: 'none', zIndex: start.zIndex }], { duration: DURATION, easing: EASING })], roomy);
      else this.#launchGhost(id, box, to, start, roomy);
    }
  }

  #launchGhost(id: string, box: HTMLElement, to: CardPlace, start: Keyframe, roomy: readonly Element[]): void {
    const ghost = ghostOf(box);
    for (const [name, value] of Object.entries({ left: to.left, top: to.top, width: box.offsetWidth })) ghost.style.setProperty(name, `${value}px`);
    document.body.append(ghost);
    this.#launch(id, ghost, [
      ghost.animate([start, { transform: 'none' }], { duration: DURATION, easing: EASING }),
      box.animate([{ opacity: 0 }, { opacity: 0 }], { duration: DURATION }),
    ], roomy);
  }

  #launch(id: string, ghost: HTMLElement | null, animations: readonly Animation[], roomy: readonly Element[]): void {
    for (const list of roomy) list.classList.add('roomy');
    const land = (): void => {
      if (!this.#flights.delete(id)) return;
      animations[0]!.onfinish = null;
      for (const animation of animations) animation.cancel();
      ghost?.remove();
      if (!this.#flights.size) for (const list of document.querySelectorAll('.roomy')) list.classList.remove('roomy');
    };
    animations[0]!.onfinish = land;
    this.#flights.set(id, { ghost, land });
  }

  #highlight(id: string): void {
    const ring = '0 0 0 3px var(--thread)';
    this.#boxOf(id)?.animate([{ boxShadow: ring }, { boxShadow: ring, offset: 0.7 }, {}], { duration: HIGHLIGHT });
  }
}
