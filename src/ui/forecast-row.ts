import { formatDay, formatPlanned } from '../board/dates';
import { duration } from '../board/estimates';
import type { Planned } from '../board/forecast';
import type { WorkTime } from '../board/work-time';
import { t } from '../i18n';
import type { BoardState, Card } from '../model/types';
import { el } from './dom';
import { icon } from './icons';
import { personName } from './names';
import { personBadge } from './parts';

/** What a row needs to know about the rest. */
export interface RowContext {
  readonly state: BoardState;
  readonly time: WorkTime;
  readonly today: string;
  /** How far the chart goes. */
  readonly last: number;
}

const place = (element: HTMLElement, at: number, length = 0): void => {
  element.style.setProperty('--at', String(at));
  element.style.setProperty('--long', String(length));
};

const othersOf = (card: Card, state: BoardState): readonly HTMLElement[] => card.people.slice(1).map((id) => personBadge(state.people[id]!));

/** A card in the forecast: its name, its bar, and what there is to say about it. The bar goes on the row of its group when that is closed. */
export class ForecastRow {
  readonly bar = el('div', { class: 'bar', attrs: { role: 'group', 'aria-roledescription': t.card.role, 'aria-describedby': 'forecast-help', tabindex: -1 } });
  readonly #name = el('span', { class: 'forecast-name' });
  readonly #due = el('div', { class: 'due-line' });
  readonly #notes = el('div', { class: 'bar-notes' });
  readonly #track = el('div', { class: 'track' }, this.#due, this.#notes);
  readonly element: HTMLElement;

  constructor(id: string, open: (id: string) => void) {
    this.bar.dataset.card = id;
    const onClick = (): void => open(id);
    this.bar.addEventListener('click', onClick);
    this.element = el('li', { class: 'forecast-row' }, el('div', { class: 'forecast-side', on: { click: onClick } }, this.#name), this.#track);
  }

  /** To call when the group is open. */
  takeBar(): void {
    if (this.bar.parentElement !== this.#track) this.#track.append(this.bar);
  }

  update(one: Planned, context: RowContext): void {
    const { card, start, end, due, late, guessed } = one;
    this.#name.textContent = card.title;
    this.#name.title = card.title;
    place(this.bar, start, end - start);
    if (card.color) this.bar.dataset.color = card.color;
    else delete this.bar.dataset.color;
    this.bar.classList.toggle('guessed', guessed);
    this.bar.classList.toggle('late', late > 0);
    // The part of the bar after the due date: all of it, if that was before the beginning.
    const over = el('span', { class: 'bar-late' });
    over.style.setProperty('--long', String(Math.min(late, end - start)));
    this.bar.replaceChildren(...(late ? [over] : []), el('span', { class: 'bar-title', text: card.title }), el('span', { class: 'bar-time', text: duration(end - start) }),
      el('span', { class: 'people', attrs: { 'aria-hidden': 'true' } }, ...othersOf(card, context.state)));
    this.#describe(one, context);
    // Far from everything else, it is only told.
    this.#due.hidden = due === null || due > context.last;
    if (due !== null) {
      place(this.#due, Math.max(0, due));
      this.#due.title = t.forecast.due(formatDay(card.due!));
    }
    place(this.#notes, end);
    this.#notes.replaceChildren(...this.#notesOf(one, context));
  }

  #describe({ card, start, end, late, guessed, missing }: Planned, { state, time, today }: RowContext): void {
    const at = ({ day, minute }: { readonly day: string; readonly minute: number }): string => formatPlanned(day, minute, today);
    const people = card.people.map((id) => personName(state.people[id]!));
    const words = t.forecast;
    const said = [
      words.spoken(people[0] ?? words.nobody, at(time.startAt(start)), at(time.endAt(end))),
      ...(people.length > 1 ? [words.others(t.list(people.slice(1)))] : []),
      guessed ? words.noEstimate(duration(end - start, 'long')) : t.card.estimate(duration(end - start, 'long')),
      ...(card.due ? [words.due(formatDay(card.due))] : []),
      ...(late ? [words.lateBy(duration(late, 'long', time.length))] : []),
      ...(missing.length ? [words.missing(t.list(missing.map(({ title }) => title)))] : []),
    ];
    this.bar.setAttribute('aria-label', [card.title, ...said].join(', '));
    this.bar.title = [card.title, ...said].join('\n');
  }

  #notesOf({ card, late, missing }: Planned, { state, time }: RowContext): readonly HTMLElement[] {
    const others = othersOf(card, state);
    const lacking = t.forecast.missing(t.list(missing.map(({ title }) => title)));
    return [
      ...(late ? [el('span', { class: 'late-by' }, icon('alert'), t.forecast.lateBy(duration(late, 'narrow', time.length)))] : []),
      ...(missing.length ? [el('span', { class: 'lacking', attrs: { title: lacking } }, icon('needs'), String(missing.length))] : []),
      ...(others.length ? [el('span', { class: 'people' }, ...others)] : []),
    ];
  }
}
