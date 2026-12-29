import { dayAfter, formatDue, formatMinute, formatWeekday, monthName } from './dates';
import type { Scale } from './view-choice';
import { weekdayOf, type WorkTime } from './work-time';

/** A piece of the axis, on the line of the working time. */
export interface Tick {
  readonly at: number;
  readonly length: number;
  readonly text: string;
}

/** Two rows: the second one has the smaller pieces. */
export interface Axis {
  readonly top: readonly Tick[];
  readonly bottom: readonly Tick[];
}

const HOUR = 60;

interface Day { readonly n: number; readonly day: string }

/** The days with the same key, together. */
function together(days: readonly Day[], length: number, keyOf: (day: string) => string, textOf: (key: string, day: string) => string): readonly Tick[] {
  const groups = new Map<string, readonly Day[]>();
  for (const one of days) groups.set(keyOf(one.day), [...groups.get(keyOf(one.day)) ?? [], one]);
  return [...groups].map(([key, inside]) => ({ at: inside[0]!.n * length, length: inside.length * length, text: textOf(key, inside[0]!.day) }));
}

const mondayOf = (day: string): string => dayAfter(day, 1 - weekdayOf(day));

/** What is written over the bars, from one working day to another, both included. `today` leaves out the year when it is obvious. */
export function axisOf(time: WorkTime, scale: Scale, first: number, last: number, today: string): Axis {
  const { length } = time;
  const days = Array.from({ length: last - first + 1 }, (_, n): Day => ({ n: first + n, day: time.dayAt(first + n) }));
  const months = together(days, length, (day) => day.slice(0, 7), (_, day) => monthName(day));
  const each = (text: (day: string) => string): readonly Tick[] => days.map(({ n, day }) => ({ at: n * length, length, text: text(day) }));
  if (scale === 'weeks') return { top: months, bottom: together(days, length, mondayOf, (_, day) => formatDue(day, today)) };
  if (scale === 'days') return { top: months, bottom: each((day) => `${formatWeekday(day)} ${Number(day.slice(8))}`) };
  const hours = Array.from({ length: Math.ceil(length / HOUR) }, (_, n) => n * HOUR);
  return {
    top: each((day) => `${formatWeekday(day)} ${formatDue(day, today)}`),
    bottom: days.flatMap(({ n }) => hours.map((hour): Tick => ({ at: n * length + hour, length: Math.min(HOUR, length - hour), text: formatMinute(time.from + hour) }))),
  };
}
