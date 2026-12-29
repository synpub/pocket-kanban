import { formatPlanned } from '../board/dates';
import { duration } from '../board/estimates';
import type { Forecast } from '../board/forecast';
import type { Scale } from '../board/view-choice';
import { t } from '../i18n';
import { el } from './dom';
import { icon } from './icons';
import { onlyToEdit, textButton } from './parts';

export interface ForecastHeadEvents {
  readonly onLate: () => void;
  readonly onScale: (scale: Scale) => void;
  readonly onToday: () => void;
  readonly onRules: () => void;
}

const SCALES: Readonly<Record<Scale, string>> = { hours: t.forecast.hours, days: t.forecast.byDay, weeks: t.forecast.weeks };

/** Over the bars: what the forecast says in short, and how it is shown. */
export class ForecastHead {
  readonly element: HTMLElement;
  readonly #end = el('p', { class: 'forecast-end' });
  readonly #late: HTMLButtonElement;
  readonly #lateText = el('span');
  readonly #guessed = el('p', { class: 'hint' });
  readonly #unplanned = el('p', { class: 'hint' });
  readonly #scales: ReadonlyMap<Scale, HTMLInputElement>;

  constructor({ onLate, onScale, onToday, onRules }: ForecastHeadEvents) {
    this.#late = el('button', { class: 'late-button', attrs: { type: 'button', title: t.forecast.lateHint }, on: { click: onLate } }, icon('alert'), this.#lateText);
    this.#scales = new Map(Object.keys(SCALES).map((name) => {
      const scale = name as Scale;
      return [scale, el('input', { attrs: { type: 'radio', name: 'forecast-scale', value: scale }, on: { change: () => onScale(scale) } })];
    }));
    const scales = [...this.#scales].map(([scale, input]) => el('label', {}, input, el('span', { text: SCALES[scale] })));
    this.element = el('header', { class: 'forecast-head' }, this.#end, this.#late, this.#guessed, this.#unplanned,
      el('div', { class: 'forecast-tools' },
        el('div', { class: 'segments', attrs: { role: 'radiogroup', 'aria-label': t.forecast.scale } }, ...scales),
        textButton(t.forecast.today, onToday, 'small'), onlyToEdit(textButton(`${t.forecast.rules}…`, onRules, 'small'))));
  }

  /** `late` are those that the button can lead to: with a filter, only those that match. */
  update({ groups, end, time, unplanned }: Forecast, late: number, { scale, usual, today }: { readonly scale: Scale; readonly usual: number; readonly today: string }): void {
    const cards = groups.flatMap((group) => group.cards);
    const guessed = cards.filter((one) => one.guessed).length;
    const { day, minute } = time.endAt(end);
    this.#end.hidden = !cards.length;
    this.#end.textContent = t.forecast.end(formatPlanned(day, minute, today));
    this.#late.hidden = !late;
    this.#lateText.textContent = t.forecast.late(late);
    this.#guessed.hidden = !guessed;
    this.#guessed.textContent = t.forecast.guessed(guessed, duration(usual));
    this.#unplanned.hidden = !unplanned;
    this.#unplanned.textContent = t.forecast.unplanned(unplanned);
    this.#scales.get(scale)!.checked = true;
  }
}
