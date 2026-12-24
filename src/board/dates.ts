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

const formatter = (year?: 'numeric'): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year, timeZone: 'UTC' });
/** Slow to create, so only once. */
const SAME_YEAR = formatter();
const OTHER_YEAR = formatter('numeric');

const MOMENT = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });

/** Date and time where the user is. */
export const formatMoment = (at: number): string => MOMENT.format(at);

export function formatDue(due: string, today: string): string {
  return (due.slice(0, 4) === today.slice(0, 4) ? SAME_YEAR : OTHER_YEAR).format(new Date(`${due}T00:00:00Z`));
}

export const dayAfter = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
