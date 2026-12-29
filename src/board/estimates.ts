import { LOCALE } from '../i18n';
import { ESTIMATE } from '../model/limits';
import type { ForecastRules } from '../model/types';

/** What a card of this board can be estimated: the multiples of the step, and the longest one (F1-120). */
export function offered({ step, max }: Pick<ForecastRules, 'step' | 'max'>): readonly number[] {
  const all = Array.from({ length: Math.floor(max / step) }, (_, n) => (n + 1) * step);
  return all.at(-1) === max ? all : [...all, max];
}

/** Among those offered. The shorter one, if two are as close. */
export const nearest = (minutes: number, choices: readonly number[]): number =>
  choices.reduce((best, one) => (Math.abs(one - minutes) < Math.abs(best - minutes) ? one : best));

/** The steps that a board can have. */
export const STEPS: readonly number[] = offered({ step: ESTIMATE.block, max: ESTIMATE.longestStep });

/** The longest estimates that a board can have: by quarters up to two hours, by halves up to a day, then by hours. */
export const LONGEST: readonly number[] = offered({ step: ESTIMATE.block, max: ESTIMATE.longest })
  .filter((minutes) => minutes % (minutes <= 120 ? 15 : minutes <= 480 ? 30 : 60) === 0);

type Width = 'narrow' | 'long';
const UNITS = (['narrow', 'long'] as const).reduce((all, unitDisplay) => ({
  ...all, [unitDisplay]: (['day', 'hour', 'minute'] as const).map((unit) => new Intl.NumberFormat(LOCALE, { style: 'unit', unit, unitDisplay })),
}), {} as Readonly<Record<Width, readonly Intl.NumberFormat[]>>);

/** As in 1h 30m, or in words. `day` is how much work there is in one: without it, only hours. */
export function duration(minutes: number, width: Width = 'narrow', day = Infinity): string {
  const days = Math.floor(minutes / day);
  const rest = days ? minutes - days * day : minutes;
  const parts = [days, Math.floor(rest / 60), rest % 60];
  return parts.flatMap((value, n) => (value ? [UNITS[width][n]!.format(value)] : [])).join(' ');
}
