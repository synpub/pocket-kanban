import { dayAfter, dayOf, LAST_DAY, monthAfter, monthName, spokenDay, weekdays, weeksOf, withinCalendar as within } from '../board/dates';
import { t } from '../i18n';
import { el } from './dom';
import { iconButton, textButton } from './parts';

/** A month to choose a day from. Chrome's own cannot follow the settings about dates. */
export class Calendar {
  readonly element: HTMLElement;
  readonly #onPick: (day: string) => void;
  readonly #month = el('p', { class: 'month', attrs: { 'aria-live': 'polite' } });
  readonly #grid = el('table', { attrs: { role: 'grid' }, on: { keydown: (event) => this.#onKey(event) } });
  #chosen: string | null = null;
  #today = '';
  /** The day reached by Tab, whose month is shown. */
  #current = '';

  /** `button` opens and closes it. `read` gives the day chosen by now. */
  constructor(button: HTMLButtonElement, read: () => string | null, onPick: (day: string) => void) {
    this.#onPick = onPick;
    const turn = (name: 'first' | 'back' | 'next' | 'last', label: string, months: number): HTMLElement =>
      iconButton(name, label, () => { this.#current = within(monthAfter(this.#current, months)); this.#draw(); });
    this.element = el('div', { class: 'calendar', attrs: { popover: 'auto', role: 'dialog', 'aria-label': t.calendar.title }, on: {
      beforetoggle: ({ newState }) => {
        button.setAttribute('aria-expanded', String(newState === 'open'));
        if (newState === 'open') this.#start(read());
      },
    } },
      el('div', { class: 'calendar-head' }, turn('first', t.calendar.previousYear, -12), turn('back', t.calendar.previousMonth, -1), this.#month,
        turn('next', t.calendar.nextMonth, 1), turn('last', t.calendar.nextYear, 12)),
      this.#grid, textButton(t.calendar.today, () => this.#pick(this.#today), 'small'));
    button.popoverTargetElement = this.element;
  }

  #start(chosen: string | null): void {
    this.#today = dayOf(new Date());
    this.#chosen = chosen;
    this.#current = within(chosen ?? this.#today);
    this.#draw();
  }

  #pick(day: string): void {
    this.element.hidePopover();
    this.#onPick(day);
  }

  #focus(): void {
    this.#grid.querySelector<HTMLElement>('[tabindex="0"]')!.focus();
  }

  #draw(): void {
    this.#month.textContent = monthName(this.#current);
    this.#grid.setAttribute('aria-label', monthName(this.#current));
    this.#grid.replaceChildren(
      el('thead', {}, el('tr', {}, ...weekdays().map(({ short, name }) => el('th', { text: short, attrs: { scope: 'col', abbr: name } })))),
      el('tbody', {}, ...weeksOf(this.#current).map((week) => el('tr', {}, ...week.map((day) => this.#cell(day))))));
  }

  #cell(day: string | null): HTMLElement {
    if (!day) return el('td', { attrs: { role: 'gridcell' } });
    const chosen = day === this.#chosen;
    const button = el('button', {
      class: 'day', text: String(Number(day.slice(8))),
      attrs: { type: 'button', tabindex: day === this.#current ? 0 : -1, autofocus: day === this.#current, disabled: day !== within(day), 'aria-label': spokenDay(day), ...(day === this.#today ? { 'aria-current': 'date' } : {}) },
      on: { click: () => this.#pick(day) },
    });
    button.classList.toggle('other', day.slice(0, 7) !== this.#current.slice(0, 7));
    return el('td', { attrs: { role: 'gridcell', 'aria-selected': String(chosen) } }, button);
  }

  #onKey(event: KeyboardEvent): void {
    const { key, shiftKey } = event;
    const inWeek = weeksOf(this.#current).find((week) => week.includes(this.#current))!;
    const moves: Readonly<Record<string, () => string>> = {
      ArrowLeft: () => dayAfter(this.#current, -1), ArrowRight: () => dayAfter(this.#current, 1), ArrowUp: () => dayAfter(this.#current, -7), ArrowDown: () => dayAfter(this.#current, 7),
      Home: () => inWeek[0]!, End: () => inWeek[6] ?? LAST_DAY,
      PageUp: () => monthAfter(this.#current, shiftKey ? -12 : -1), PageDown: () => monthAfter(this.#current, shiftKey ? 12 : 1),
    };
    const to = moves[key]?.();
    if (to === undefined) return;
    event.preventDefault();
    this.#current = within(to);
    this.#draw();
    this.#focus();
  }
}
