import { firstWeekday, formatMinute, weekdays } from '../board/dates';
import { duration, LONGEST, nearest, offered, STEPS } from '../board/estimates';
import { reuseEqual } from '../board/reuse';
import { t } from '../i18n';
import { HOURS } from '../model/limits';
import type { Op } from '../model/schema';
import type { ForecastRules } from '../model/types';
import { ask, submit } from './dialogs';
import { el } from './dom';
import { hint } from './parts';

const TIMES: readonly number[] = Array.from({ length: HOURS.day / HOURS.block + 1 }, (_, n) => n * HOURS.block);

interface Choice {
  readonly field: HTMLElement;
  /** Offers other values, and chooses one of them. */
  readonly offer: (values: readonly number[], chosen: number) => void;
  readonly value: () => number;
}

/** `chosen` is always among those offered, even if another program has put it there. */
function choice(label: string, text: (value: number) => string, onChange: () => void): Choice {
  const input = el('select', { on: { change: onChange } });
  return {
    field: el('label', { class: 'field' }, el('span', { text: label }), input),
    offer: (values, chosen) => {
      const all = values.includes(chosen) ? values : [...values, chosen].toSorted((a, b) => a - b);
      input.replaceChildren(...all.map((value) => el('option', { text: text(value), attrs: { value } })));
      input.value = String(chosen);
    },
    value: () => Number(input.value),
  };
}

/** The step, the longest one, and the one of the cards that have none: they depend on each other. */
function estimateFields(current: ForecastRules): { readonly fields: readonly HTMLElement[]; readonly read: () => Pick<ForecastRules, 'step' | 'max' | 'estimate'> } {
  const words = t.forecast;
  const moved = el('p', { class: 'hint', attrs: { role: 'status' } });
  const read = (): Pick<ForecastRules, 'step' | 'max' | 'estimate'> => ({ step: step.value(), max: max.value(), estimate: usual.value() });
  // What the user wants: trying another step and going back must not change them.
  let longest = current.max;
  let wanted = current.estimate;
  const update = (): void => {
    const by = step.value();
    const limit = Math.max(longest, by);
    max.offer(LONGEST.filter((minutes) => minutes >= by), limit);
    const times = offered({ step: by, max: limit });
    const best = nearest(wanted, times);
    usual.offer(times, best);
    moved.textContent = best === wanted ? '' : words.moved(duration(wanted));
  };
  const step = choice(words.step, duration, update);
  const max = choice(words.longest, duration, () => { longest = max.value(); update(); });
  const usual = choice(words.usual, duration, () => { wanted = usual.value(); moved.textContent = ''; });
  step.offer(STEPS, current.step);
  max.offer(LONGEST.filter((minutes) => minutes >= current.step), current.max);
  usual.offer(offered(current), current.estimate);
  return { fields: [step.field, max.field, usual.field, moved], read };
}

/** The working days, in the order of the weeks of the user. */
function dayFields(current: readonly number[], onChange: () => void): { readonly field: HTMLElement; readonly read: () => readonly number[] } {
  const first = firstWeekday();
  const boxes = weekdays(first).map(({ short, name }, n) => {
    const input = el('input', { attrs: { type: 'checkbox', value: (first + n) % 7 || 7, 'aria-label': name }, on: { change: onChange } });
    input.checked = current.includes(Number(input.value));
    return { input, label: el('label', { class: 'day-choice', attrs: { title: name } }, input, el('span', { text: short })) };
  });
  return {
    field: el('fieldset', { class: 'day-choices' }, el('legend', { text: t.forecast.days }), el('div', {}, ...boxes.map(({ label }) => label))),
    read: () => boxes.filter(({ input }) => input.checked).map(({ input }) => Number(input.value)).toSorted((a, b) => a - b),
  };
}

/** How the board estimates its cards, and when its people work (F1-127). Null if nothing changes. */
export async function askForecastRules(current: ForecastRules): Promise<Extract<Op, { t: 'board.set' }> | null> {
  const words = t.forecast;
  const estimates = estimateFields(current);
  const confirm = submit(t.buttons.save);
  const noDays = el('p', { class: 'hint', text: words.noDays, attrs: { role: 'alert', hidden: true } });
  const days = dayFields(current.days, () => {
    confirm.disabled = !days.read().length;
    noDays.hidden = !confirm.disabled;
  });
  let end = current.to;
  /** The end always comes after the beginning. */
  const update = (): void => to.offer(TIMES.filter((minute) => minute > from.value()), Math.max(end, from.value() + HOURS.block));
  const from = choice(words.from, formatMinute, update);
  const to = choice(words.to, formatMinute, () => { end = to.value(); });
  from.offer(TIMES.slice(0, -1), current.from);
  to.offer(TIMES.filter((minute) => minute > current.from), current.to);
  const answer = await ask(words.rules, [
    hint(words.rulesHint), el('div', { class: 'rules' }, ...estimates.fields, days.field, noDays, el('div', { class: 'rules-hours' }, from.field, to.field)),
  ], confirm, () => 'yes');
  if (answer === null) return null;
  const next = { ...estimates.read(), days: [...days.read()], from: from.value(), to: to.value() };
  return reuseEqual(current, next) === current ? null : { t: 'board.set', forecast: next };
}
