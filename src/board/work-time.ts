import type { ForecastRules } from '../model/types';
import { dayAfter, dayOf } from './dates';

/** A moment wherever the user is. */
export interface Moment {
  /** YYYY-MM-DD. */
  readonly day: string;
  /** From midnight. */
  readonly minute: number;
}

type Hours = Pick<ForecastRules, 'days' | 'from' | 'to'>;

const DAY = 86_400_000;
const WEEK = 7;
/** The plan begins at a quarter of an hour, so that it does not change at every minute (F1-125). */
const PACE = 15;

/** From Monday, 1, to Sunday, 7. */
export const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay() || WEEK;
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

export const momentOf = (now: Date): Moment => ({ day: dayOf(now), minute: now.getHours() * 60 + now.getMinutes() });

/**
 * The working time, as if there were no nights and no days off: a line of minutes, where 0 is when work begins on the
 * first day. Whatever is planned is on this line, and only at the end becomes a day and an hour.
 */
export class WorkTime {
  /** How much work there is in a day. */
  readonly length: number;
  /** The first working day: today, if there is still some work to do. */
  readonly first: string;
  /** Where the plan begins, on the line. */
  readonly start: number;
  readonly #hours: Hours;

  constructor(hours: Hours, now: Moment) {
    this.#hours = hours;
    this.length = hours.to - hours.from;
    const minute = Math.max(Math.ceil(now.minute / PACE) * PACE, hours.from);
    const today = this.#works(now.day) && minute < hours.to;
    this.first = today ? now.day : this.#nextAfter(now.day);
    this.start = today ? minute - hours.from : 0;
  }

  #works(day: string): boolean {
    return this.#hours.days.includes(weekdayOf(day));
  }

  #nextAfter(day: string): string {
    let next = dayAfter(day, 1);
    while (!this.#works(next)) next = dayAfter(next, 1);
    return next;
  }

  /** How many working days of its week come before the first one. */
  get daysBefore(): number {
    return this.#hours.days.indexOf(weekdayOf(this.first));
  }

  /** How many there are in a week. */
  get perWeek(): number {
    return this.#hours.days.length;
  }

  /** When work begins, in minutes from midnight. */
  get from(): number {
    return this.#hours.from;
  }

  /** The working days after the first one, by number. */
  dayAt(n: number): string {
    const { days } = this.#hours;
    const at = days.indexOf(weekdayOf(this.first)) + n;
    const weeks = Math.floor(at / days.length);
    return dayAfter(this.first, weeks * WEEK + days[at - weeks * days.length]! - weekdayOf(this.first));
  }

  /** Where the work of a day ends, on the line, or that of the last working day before it. Below 0 if it was before the first one. */
  endOf(day: string): number {
    const { days } = this.#hours;
    const far = daysBetween(this.first, day) + weekdayOf(this.first) - 1;
    const weeks = Math.floor(far / WEEK);
    const weekday = far - weeks * WEEK + 1;
    const before = days.filter((other) => other <= weekday).length;
    return (weeks * days.length + before - days.indexOf(weekdayOf(this.first))) * this.length;
  }

  /** When something begins. */
  startAt(at: number): Moment {
    const n = Math.floor(at / this.length);
    return { day: this.dayAt(n), minute: this.#hours.from + at - n * this.length };
  }

  /** When something ends: at the end of a day, not at the beginning of the next one. */
  endAt(at: number): Moment {
    const n = Math.ceil(at / this.length) - 1;
    return { day: this.dayAt(n), minute: this.#hours.from + at - n * this.length };
  }
}
