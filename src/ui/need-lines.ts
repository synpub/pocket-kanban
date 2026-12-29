import { lineBetween, visibleBox, type Box, type Line } from '../board/lines';
import { isCompleted } from '../model/needs';
import type { BoardState } from '../model/types';
import { svg } from './svg';

/** More than these would only be a tangle, and slow. Those of the card selected are always drawn. */
const MOST = 1_000;

/** Cards may still be on their way for this long after a change, in milliseconds. */
const SETTLES_IN = 500;

interface Link {
  readonly from: string;
  readonly to: string;
  readonly done: boolean;
}

interface Shown {
  readonly box: Box;
  /** What it scrolls in. */
  readonly around: Element | null;
}

/** Where the cards can be seen in it. What stays still at its top and on its left, if there is something, covers them. */
function inside(around: Element): Box {
  const box = around.getBoundingClientRect();
  const corner = around.querySelector('[data-corner]')?.getBoundingClientRect();
  return corner ? { left: corner.right, top: corner.bottom, right: box.right, bottom: box.bottom } : box;
}

/** All the lines that look the same are one drawing: there can be thousands. */
class Strokes {
  readonly element: SVGGElement;
  readonly #halo = svg('path', { class: 'halo' });
  readonly #curve = svg('path', { class: 'curve' });
  readonly #arrow = svg('path', { class: 'arrow' });

  constructor(name: string) {
    this.element = svg('g', { class: name }, this.#halo, this.#curve, this.#arrow);
  }

  draw(lines: readonly Line[]): void {
    const curves = lines.map(({ curve }) => curve).join('');
    this.#halo.setAttribute('d', curves);
    this.#curve.setAttribute('d', curves);
    this.#arrow.setAttribute('d', lines.map(({ arrow }) => arrow).join(''));
  }
}

/** A line from each card to those it depends on, over the board (F1-102). Every element with `data-card` is a card, wherever it is. */
export class NeedLines {
  readonly element = svg('svg', { class: 'need-lines', 'aria-hidden': 'true' });
  readonly #root: HTMLElement;
  readonly #groups = { open: new Strokes('open'), done: new Strokes('done'), openStrong: new Strokes('open strong'), doneStrong: new Strokes('done strong') };
  readonly #stop = new AbortController();
  readonly #sizes = new ResizeObserver(() => this.#later());
  #links: readonly Link[] = [];
  #cards: ReadonlyMap<string, HTMLElement> = new Map();
  /** Under the pointer, or selected. */
  #active: string | null = null;
  #settledAt = 0;
  #frame = 0;

  constructor(root: HTMLElement) {
    this.#root = root;
    this.element.append(...Object.values(this.#groups).map(({ element }) => element));
    const { signal } = this.#stop;
    const selected = (): string | null => root.querySelector<HTMLElement>('[data-card]:focus')?.dataset.card ?? null;
    const follow = (event: Event): void => this.#activate((event.target as Element).closest<HTMLElement>('[data-card]')?.dataset.card ?? selected());
    root.addEventListener('pointerover', follow, { signal });
    root.addEventListener('focusin', follow, { signal });
    root.addEventListener('pointerleave', () => this.#activate(selected()), { signal });
    root.addEventListener('scroll', () => this.#later(), { capture: true, passive: true, signal });
  }

  /** `shown` holds the cards that may have lines. Null hides them all. Tells how many there are. */
  update(state: BoardState | null, shown: HTMLElement): number {
    const visible = new Map([...(state ? shown.querySelectorAll<HTMLElement>('[data-card]') : [])].map((card) => [card.dataset.card!, card]));
    this.#cards = visible;
    this.#links = state ? [...visible.keys()].flatMap((from) => (state.cards[from]?.needs ?? [])
      .filter((to) => visible.has(to)).map((to) => ({ from, to, done: isCompleted(state, state.cards[to]!) }))) : [];
    this.element.toggleAttribute('hidden', !state);
    this.#sizes.disconnect();
    if (!this.#links.length) {
      this.#draw();
      return 0;
    }
    // Whatever makes a card larger moves the others too.
    for (const element of [this.#root, ...visible.values()]) this.#sizes.observe(element);
    this.#settledAt = performance.now() + SETTLES_IN;
    this.#later();
    return this.#links.length;
  }

  /** The cards have gone elsewhere, and nothing else tells it. */
  moved(): void {
    this.#later();
  }

  destroy(): void {
    this.#stop.abort();
    this.#sizes.disconnect();
    cancelAnimationFrame(this.#frame);
    this.element.remove();
  }

  #activate(card: string | null): void {
    if (card === this.#active) return;
    this.#active = card;
    this.#later();
  }

  #later(): void {
    if (this.#frame || !this.#links.length) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#draw();
      if (performance.now() < this.#settledAt) this.#later();
    });
  }

  #draw(): void {
    const page = this.#root.getBoundingClientRect();
    const links = this.#links.filter(({ from, to }, n) => n < MOST || from === this.#active || to === this.#active);
    const places = this.#places(page, links);
    const lines = links.map(({ from, to, done }) => {
      const [a, b] = [places.get(from)!, places.get(to)!];
      const inList = a.around !== null && a.around === b.around && (a.around as HTMLElement).dataset.clip === 'list';
      return { line: lineBetween(a.box, b.box, inList), done, strong: from === this.#active || to === this.#active };
    });
    const only = (done: boolean, strong: boolean): readonly Line[] => lines.filter((one) => one.done === done && one.strong === strong).map(({ line }) => line);
    this.#groups.open.draw(only(false, false));
    this.#groups.done.draw(only(true, false));
    this.#groups.openStrong.draw(only(false, true));
    this.#groups.doneStrong.draw(only(true, true));
    this.element.classList.toggle('some-strong', lines.some(({ strong }) => strong));
  }

  /** Measured all together, before anything is drawn. */
  #places(page: Box, links: readonly Link[]): ReadonlyMap<string, Shown> {
    const scrollers = new Map<Element, Box>();
    const relative = ({ left, top, right, bottom }: Box): Box => ({ left: left - page.left, right: right - page.left, top: top - page.top, bottom: bottom - page.top });
    return new Map([...new Set(links.flatMap(({ from, to }) => [from, to]))].map((id): readonly [string, Shown] => {
      const card = this.#cards.get(id)!;
      const around = card.closest('[data-clip]');
      const box = relative(card.getBoundingClientRect());
      if (!around) return [id, { box, around }];
      const edges = scrollers.get(around) ?? relative(inside(around));
      scrollers.set(around, edges);
      return [id, { box: visibleBox(box, edges), around }];
    }));
  }
}
