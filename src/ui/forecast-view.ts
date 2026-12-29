import { dayOf } from '../board/dates';
import { forecast, type Forecast, type Planned } from '../board/forecast';
import { axisOf, type Tick } from '../board/forecast-axis';
import { saveForecast, savedForecast, type ForecastChoice, type Scale } from '../board/view-choice';
import { momentOf, WorkTime } from '../board/work-time';
import { LOCALE, t } from '../i18n';
import type { BoardState, Card } from '../model/types';
import type { BoardCommands } from './commands';
import { el, reconcile } from './dom';
import { ForecastGroup } from './forecast-group';
import { ForecastHead } from './forecast-head';
import { ForecastRow } from './forecast-row';
import { personName } from './names';

/** How wide a working day is, in pixels. By hours, it is up to how long the day is. */
const DAY_WIDTH = { days: 124, weeks: 30 } as const;
const HOUR_WIDTH = 72;
/** After the last bar, for what is written next to it. */
const ROOM = 220;
/** How many days out of sight have their name already. */
const AHEAD = 4;
/** The due dates further than this from the end are not worth so much empty space, in working days. */
const FAR = 10;
/** Every so often it looks at the clock: the forecast begins now. */
const LOOKS_EVERY = 30_000;
const STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
/** In what is saved, for the cards that are not assigned. */
const NOBODY = '';

const tickView = ({ at, length, text }: Tick): HTMLElement => {
  const tick = el('div', { class: 'tick' }, el('span', { text }));
  tick.style.setProperty('--at', String(at));
  tick.style.setProperty('--long', String(length));
  return tick;
};

/** When each card would be done: a group for each person, and a row for each card (F1-121). */
export class ForecastView {
  readonly element: HTMLElement;
  readonly #commands: BoardCommands;
  readonly #onMoved: () => void;
  readonly #head: ForecastHead;
  readonly #top = el('div', { class: 'ticks' });
  readonly #bottom = el('div', { class: 'ticks' });
  readonly #groupList = el('div', { class: 'forecast-groups' });
  readonly #chart: HTMLElement;
  readonly #scroller: HTMLElement;
  readonly #empty = el('p', { class: 'forecast-empty' });
  readonly #rows = new Map<string, ForecastRow>();
  readonly #groups = new Map<string, ForecastGroup>();
  readonly #sizes = new ResizeObserver(() => this.#layOut());
  readonly #timer: number;
  #choice: ForecastChoice;
  #drawn: { readonly state: BoardState; readonly matches: (card: Card) => boolean; readonly plan: Forecast } | null = null;
  /** Those shown, from the top. */
  #order: readonly Planned[] = [];
  /** The one bar reached by Tab; the arrows go to the others. */
  #current: string | null = null;
  #labeled = '';
  /** The late card shown last by the button at the top. */
  #lastLate = '';

  /** `onMoved` is told when the bars go elsewhere by themselves. */
  constructor(readonly board: string, commands: BoardCommands, onMoved: () => void) {
    this.#commands = commands;
    this.#onMoved = onMoved;
    this.#choice = savedForecast(board);
    this.#head = new ForecastHead({
      onLate: () => this.#goToLate(), onScale: (scale) => this.#setScale(scale),
      onToday: () => this.#scroller.scrollTo({ left: 0 }), onRules: () => commands.changeForecastRules(),
    });
    const corner = el('div', { class: 'forecast-side' });
    corner.dataset.corner = '';
    this.#chart = el('div', { class: 'forecast-chart' },
      // A screen reader hears the times from the bars.
      el('div', { class: 'forecast-axis', attrs: { 'aria-hidden': 'true' } }, corner, el('div', { class: 'track' }, this.#top, this.#bottom)), this.#groupList);
    this.#scroller = el('div', { class: 'forecast-scroller', on: { scroll: () => this.#label() } }, this.#chart);
    this.#scroller.dataset.clip = 'both';
    this.element = el('main', { class: 'forecast', attrs: { 'aria-label': t.forecast.name }, on: { keydown: (event) => this.#onKey(event), focusin: (event) => this.#onFocus(event) } },
      this.#head.element, this.#empty, this.#scroller, el('p', { text: t.forecast.barHelp, attrs: { id: 'forecast-help', hidden: true } }));
    this.#sizes.observe(this.#scroller);
    this.#timer = window.setInterval(() => this.#onTime(), LOOKS_EVERY);
  }

  destroy(): void {
    clearInterval(this.#timer);
    this.#sizes.disconnect();
    this.element.remove();
  }

  /** Cards that do not `match` the filters are left out, but they still take their time (F1-128). */
  render(state: BoardState, matches: (card: Card) => boolean): void {
    const nameOf = (id: string): string => personName(state.people[id]!);
    const plan = forecast(state, momentOf(new Date()), (a, b) => nameOf(a).localeCompare(nameOf(b), LOCALE) || (a < b ? -1 : 1));
    this.#drawn = { state, matches, plan };
    const focused = this.element.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const today = dayOf(new Date());
    const shown = plan.groups.map((group) => ({ group, cards: group.cards.filter(({ card }) => matches(card)) })).filter(({ cards }) => cards.length);
    const place = this.#order.findIndex(({ card }) => card.id === this.#current);
    this.#order = shown.flatMap(({ cards }) => cards);
    this.#head.update(plan, this.#order.filter(({ late }) => late > 0).length, { scale: this.#choice.scale, usual: state.forecast.estimate, today });
    this.#empty.hidden = this.#order.length > 0;
    this.#empty.textContent = plan.groups.length ? t.forecast.filtered : t.forecast.empty;
    this.#scroller.hidden = !this.#empty.hidden;
    const context = { state, time: plan.time, today, last: this.#last };
    for (const one of this.#order) this.#rowOf(one.card.id).update(one, context);
    const groups = shown.map(({ group, cards }) => ({ group, view: this.#groupOf(group.person), rows: cards.map(({ card }) => this.#rowOf(card.id)), closed: this.#isClosed(group.person) }));
    for (const { view, rows, closed } of groups) view.adopt(rows, closed);
    for (const { group, view, rows, closed } of groups) view.update(group, rows, closed, context);
    reconcile(this.#groupList, groups.map(({ view }) => view.element));
    this.#forget();
    this.#layOut();
    this.#setCurrent(this.#current, place);
    this.#followFocus(focused);
  }

  #isClosed(person: string | null): boolean {
    return this.#choice.closed.includes(person ?? NOBODY);
  }

  #rowOf(id: string): ForecastRow {
    const row = this.#rows.get(id) ?? new ForecastRow(id, (card) => this.#commands.openCard(card));
    this.#rows.set(id, row);
    return row;
  }

  #groupOf(person: string | null): ForecastGroup {
    const key = person ?? NOBODY;
    const group = this.#groups.get(key) ?? new ForecastGroup(() => this.#toggle(key));
    this.#groups.set(key, group);
    return group;
  }

  /** What is not shown any more. */
  #forget(): void {
    const cards = new Set(this.#order.map(({ card }) => card.id));
    for (const id of this.#rows.keys()) if (!cards.has(id)) this.#rows.delete(id);
    for (const [person, { element }] of this.#groups) if (!element.isConnected) this.#groups.delete(person);
  }

  #choose(change: Partial<ForecastChoice>): void {
    this.#choice = { ...this.#choice, ...change };
    saveForecast(this.board, this.#choice);
  }

  #again(): void {
    if (this.#drawn) this.render(this.#drawn.state, this.#drawn.matches);
    this.#onMoved();
  }

  #toggle(person: string): void {
    const { closed } = this.#choice;
    this.#choose({ closed: closed.includes(person) ? closed.filter((other) => other !== person) : [...closed, person] });
    this.#again();
  }

  /** The moment on the left stays there. */
  #setScale(scale: Scale): void {
    const at = this.#scroller.scrollLeft / this.#pixels;
    this.#choose({ scale });
    this.#layOut();
    this.#scroller.scrollTo({ left: at * this.#pixels });
    this.#onMoved();
  }

  #onTime(): void {
    if (!this.#drawn || !this.element.isConnected) return;
    const { plan, state } = this.#drawn;
    const next = new WorkTime(state.forecast, momentOf(new Date()));
    if (next.first !== plan.time.first || next.start !== plan.time.start) this.#again();
  }

  /** How wide a minute is. */
  get #pixels(): number {
    const { scale } = this.#choice;
    return scale === 'hours' ? HOUR_WIDTH / 60 : DAY_WIDTH[scale] / this.#drawn!.plan.time.length;
  }

  /** Where the chart ends: with the last card, or with a due date a little after it. */
  get #last(): number {
    const { time, end } = this.#drawn!.plan;
    const far = end + FAR * time.length;
    return Math.max(end, ...this.#order.map(({ due }) => (due !== null && due <= far ? due : 0)));
  }

  #layOut(): void {
    if (!this.#drawn) return;
    const { time } = this.#drawn.plan;
    const style = this.#chart.style;
    style.setProperty('--minute', `${this.#pixels}px`);
    style.setProperty('--day', String(time.length));
    style.setProperty('--week', String(time.length * time.perWeek));
    style.setProperty('--before', String(time.length * time.daysBefore));
    style.setProperty('--start', String(time.start));
    style.setProperty('--width', `${this.#last * this.#pixels + ROOM}px`);
    this.#chart.dataset.scale = this.#choice.scale;
    this.#labeled = '';
    this.#label();
  }

  /** Only what is in sight, and a little more: a long forecast has thousands of hours. */
  #label(): void {
    if (!this.#drawn) return;
    const { time } = this.#drawn.plan;
    const day = time.length * this.#pixels;
    const { scrollLeft, clientWidth } = this.#scroller;
    const first = Math.max(0, Math.floor(scrollLeft / day / AHEAD) * AHEAD - AHEAD);
    const last = Math.ceil((scrollLeft + clientWidth) / day / AHEAD) * AHEAD + AHEAD;
    const key = `${first} ${last}`;
    if (key === this.#labeled) return;
    this.#labeled = key;
    const { top, bottom } = axisOf(time, this.#choice.scale, first, last, dayOf(new Date()));
    this.#top.replaceChildren(...top.map(tickView));
    this.#bottom.replaceChildren(...bottom.map(tickView));
  }

  focusOn(card: string): void {
    const id = this.#rows.has(card) ? card : this.#current;
    if (id === null) return;
    this.#rows.get(id)!.bar.focus({ preventScroll: true });
    this.reveal(id);
  }

  reveal(card: string): void {
    this.#rows.get(card)?.bar.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** From the one selected, or from the first. */
  #goToLate(): void {
    const late = this.#order.filter((one) => one.late > 0);
    const now = this.#order.findIndex(({ card }) => card.id === this.#lastLate);
    const next = late.find((one) => this.#order.indexOf(one) > now) ?? late[0];
    if (!next) return;
    this.#lastLate = next.card.id;
    this.focusOn(next.card.id);
  }

  /** If the card is not there any more, the one that has taken its place. */
  #setCurrent(card: string | null, place = 0): void {
    const near = this.#order[Math.min(Math.max(place, 0), this.#order.length - 1)];
    const next = card !== null && this.#rows.has(card) ? card : near?.card.id ?? null;
    if (this.#current !== null && this.#current !== next) this.#rows.get(this.#current)?.bar.setAttribute('tabindex', '-1');
    if (next !== null) this.#rows.get(next)!.bar.tabIndex = 0;
    this.#current = next;
  }

  /** Some browsers take the focus away from what goes to another place. If the card is gone, another one gets it. */
  #followFocus(focused: HTMLElement | null): void {
    if (!focused || document.activeElement === focused) return;
    const card = focused.dataset.card;
    if (card !== undefined) this.focusOn(card);
    else if (focused.isConnected) focused.focus({ preventScroll: true });
  }

  #onFocus(event: FocusEvent): void {
    const card = (event.target as HTMLElement).dataset.card;
    if (card !== undefined && card !== this.#current) this.#setCurrent(card);
  }

  #onKey(event: KeyboardEvent): void {
    const card = (event.target as HTMLElement).dataset.card;
    if (card === undefined || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Enter') {
      if (!event.repeat) this.#commands.openCard(card);
    } else {
      const at = this.#order.findIndex((one) => one.card.id === card);
      const to = event.key === 'Home' ? 0 : event.key === 'End' ? this.#order.length - 1 : at + (STEPS[event.key] ?? 0);
      if (to === at && !STEPS[event.key] && event.key !== 'Home' && event.key !== 'End') return;
      const next = this.#order[to];
      if (next) this.focusOn(next.card.id);
    }
    event.preventDefault();
  }
}
