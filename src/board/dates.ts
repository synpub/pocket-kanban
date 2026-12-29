import { HOURS } from '../model/limits';
import { LOCALE, t } from '../i18n';
import { settings, type DateFormat } from '../settings/settings';

export type DueStatus = 'overdue' | 'today' | 'later';

/** The calendar day where the user is, as YYYY-MM-DD. */
export function dayOf(date: Date): string {
  const pad = (n: number, length = 2): string => String(n).padStart(length, '0');
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dueStatus(due: string, today: string): DueStatus {
  if (due === today) return 'today';
  return due < today ? 'overdue' : 'later';
}

/** What the calendar goes through. After the last one, a year would have five digits. */
export const FIRST_DAY = '1900-01-01';
export const LAST_DAY = '9999-12-31';
const DAY = 86_400_000;

const asDate = (day: string): Date => new Date(`${day}T00:00:00Z`);
const formatter = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat(LOCALE, options);

/** Slow to create, so only once. */
const SHORT = formatter({ month: 'short', day: 'numeric', timeZone: 'UTC' });
const LONG = formatter({ month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const SPOKEN = formatter({ dateStyle: 'full', timeZone: 'UTC' });
const MONTH = formatter({ month: 'long', year: 'numeric', timeZone: 'UTC' });
const WEEKDAY = formatter({ weekday: 'short', timeZone: 'UTC' });
const WEEKDAY_NAME = formatter({ weekday: 'long', timeZone: 'UTC' });
const MOMENT = formatter({ dateStyle: 'medium', timeStyle: 'short' });
const TIME = formatter({ timeStyle: 'short' });
const TIME_12 = formatter({ hour: 'numeric', minute: '2-digit' });
const TIME_24 = formatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** The year is left out when it is obvious, except where it comes first. */
function numeric(day: string, format: Exclude<DateFormat, 'language'>, withYear: boolean): string {
  const [year, month, date] = day.split('-') as [string, string, string];
  if (format === 'year-first') return day;
  const text = [...(format === 'day-first' ? [date, month] : [month, date]), ...(withYear ? [year] : [])].join(t.dateSeparator);
  // A dot also follows the last number, unless it is the year.
  return withYear || t.dateSeparator !== '.' ? text : `${text}.`;
}

export function formatDay(day: string, format = settings().dates): string {
  return format === 'language' ? LONG.format(asDate(day)) : numeric(day, format, true);
}

export function formatDue(due: string, today: string, format = settings().dates): string {
  const sameYear = due.slice(0, 4) === today.slice(0, 4);
  if (format === 'language') return (sameYear ? SHORT : LONG).format(asDate(due));
  return numeric(due, format, !sameYear);
}

/** Date and time where the user is. */
export function formatMoment(at: number, format = settings().dates): string {
  if (format === 'language') return MOMENT.format(at);
  return `${numeric(dayOf(new Date(at)), format, true)}, ${formatTime(at, format)}`;
}

export const formatTime = (at: number, format = settings().dates): string => (format === 'language' ? TIME : format === 'month-first' ? TIME_12 : TIME_24).format(at);

const NEAR = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });

/** As a title: today and yesterday have a name. */
export function dayTitle(day: string, today: string): string {
  const ago = [today, dayAfter(today, -1)].indexOf(day);
  if (ago < 0) return formatDay(day);
  const name = NEAR.format(-ago, 'day');
  return name.charAt(0).toLocaleUpperCase(LOCALE) + name.slice(1);
}

/** As in Mon, Jan 4, 9:00. The time is in minutes from midnight. */
export const formatPlanned = (day: string, minute: number, today: string): string => `${formatWeekday(day)} ${formatDue(day, today)}, ${formatMinute(minute)}`;
export const formatWeekday = (day: string): string => WEEKDAY.format(asDate(day));
/** In a day with no change of the clocks. The end of the day is not midnight, which could be taken for its beginning. */
export const formatMinute = (minute: number): string => minute === HOURS.day ? '24:00' : formatTime(new Date(2000, 0, 1, 0, minute).getTime());

export const spokenDay = (day: string): string => SPOKEN.format(asDate(day));
export const monthName = (day: string): string => MONTH.format(asDate(day));

export const withinCalendar = (day: string): string => (day < FIRST_DAY ? FIRST_DAY : day > LAST_DAY ? LAST_DAY : day);

const toDay = (time: number): string => (time > asDate(LAST_DAY).getTime() ? LAST_DAY : new Date(time).toISOString().slice(0, 10));

export const dayAfter = (day: string, days: number): string => toDay(asDate(day).getTime() + days * DAY);

/** The same day of another month, or its last one if it is shorter. */
export function monthAfter(day: string, months: number): string {
  const date = asDate(`${day.slice(0, 7)}-01`);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(Number(day.slice(8)), last));
  return toDay(date.getTime());
}

/** From 0, Sunday, to 6. */
export function firstWeekday(week = settings().week): number {
  if (week !== 'language') return week === 'monday' ? 1 : 0;
  const locale = new Intl.Locale(LOCALE) as Intl.Locale & { getWeekInfo?(): { firstDay: number } };
  return (locale.getWeekInfo?.().firstDay ?? 7) % 7;
}

/** The days of the weeks that a month is part of. Null after the last day of all. */
export function weeksOf(day: string, first = firstWeekday()): readonly (readonly (string | null)[])[] {
  const start = asDate(`${day.slice(0, 7)}-01`);
  const before = (start.getUTCDay() - first + 7) % 7;
  const days = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  const last = asDate(LAST_DAY).getTime();
  return Array.from({ length: Math.ceil((before + days) / 7) }, (_, week) => Array.from({ length: 7 }, (__, n) => {
    const time = start.getTime() + (week * 7 + n - before) * DAY;
    return time > last ? null : toDay(time);
  }));
}

/** Short and full names, from the first day of the week. */
export function weekdays(first = firstWeekday()): readonly { readonly short: string; readonly name: string }[] {
  // A Sunday.
  return Array.from({ length: 7 }, (_, n) => asDate(dayAfter('2026-12-20', first + n))).map((date) => ({ short: WEEKDAY.format(date), name: WEEKDAY_NAME.format(date) }));
}
