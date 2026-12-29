import * as v from 'valibot';
import { LANGUAGES } from '../i18n/language';
import { COLORS, LIMITS } from '../model/limits';
import type { Color } from '../model/types';

/** `chrome` follows the browser. */
export const LANGUAGE_CHOICES = ['chrome', ...LANGUAGES] as const;
export const THEMES = ['system', 'light', 'dark'] as const;
export const DENSITIES = ['comfortable', 'compact'] as const;
export const WIDTHS = ['narrow', 'normal', 'wide'] as const;
export const DATE_FORMATS = ['language', 'day-first', 'month-first', 'year-first'] as const;
export const WEEK_STARTS = ['language', 'monday', 'sunday'] as const;
export const PLACES = ['top', 'bottom'] as const;
/** What a card shows on the board. Opening it always shows everything. */
export const CARD_PARTS = ['number', 'labels', 'due', 'estimate', 'people', 'checks', 'needs', 'comments', 'files'] as const;
export const MAX_NEW_COLUMNS = 10;

export type DateFormat = (typeof DATE_FORMATS)[number];
export type WeekStart = (typeof WEEK_STARTS)[number];
export type CardPart = (typeof CARD_PARTS)[number];
export interface NewColumn { readonly name: string; readonly done: boolean }

/** The preferences of whoever uses this browser. They are not part of any board. */
export interface Settings {
  readonly language: (typeof LANGUAGE_CHOICES)[number];
  readonly theme: (typeof THEMES)[number];
  readonly color: Color;
  readonly density: (typeof DENSITIES)[number];
  readonly width: (typeof WIDTHS)[number];
  readonly hidden: readonly CardPart[];
  readonly dates: DateFormat;
  readonly week: WeekStart;
  /** Null for the usual ones, whose names depend on the language. */
  readonly columns: readonly NewColumn[] | null;
  readonly newCards: (typeof PLACES)[number];
  /** Before what can be undone. */
  readonly confirm: boolean;
  readonly animate: boolean;
}

export const INITIAL: Settings = {
  language: 'chrome', theme: 'system', color: 'blue', density: 'comfortable', width: 'normal', hidden: [], dates: 'language', week: 'language',
  columns: null, newCards: 'bottom', confirm: true, animate: true,
};

const NewColumns = v.pipe(
  v.array(v.object({ name: v.pipe(v.string(), v.regex(/\S/), v.maxLength(LIMITS.name), v.check((name) => name.isWellFormed())), done: v.boolean() })),
  v.minLength(1), v.maxLength(MAX_NEW_COLUMNS),
);

/** Each one on its own: one that cannot be read, or that this version does not have, must not lose the others. */
const SettingsSchema = v.object({
  language: v.fallback(v.picklist(LANGUAGE_CHOICES), INITIAL.language),
  theme: v.fallback(v.picklist(THEMES), INITIAL.theme),
  color: v.fallback(v.picklist(COLORS), INITIAL.color),
  density: v.fallback(v.picklist(DENSITIES), INITIAL.density),
  width: v.fallback(v.picklist(WIDTHS), INITIAL.width),
  hidden: v.fallback(v.array(v.picklist(CARD_PARTS)), []),
  dates: v.fallback(v.picklist(DATE_FORMATS), INITIAL.dates),
  week: v.fallback(v.picklist(WEEK_STARTS), INITIAL.week),
  columns: v.fallback(v.nullable(NewColumns), null),
  newCards: v.fallback(v.picklist(PLACES), INITIAL.newCards),
  confirm: v.fallback(v.boolean(), INITIAL.confirm),
  animate: v.fallback(v.boolean(), INITIAL.animate),
});

const KEY = 'pocket-kanban:settings';

/** Only what differs from the start is saved: the rest follows the version in use. */
function parse(text: string | null): Settings {
  if (text === null) return INITIAL;
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data !== 'object' || data === null) return INITIAL;
    return v.parse(SettingsSchema, { ...INITIAL, ...data });
  } catch (error) {
    console.warn('[Pocket Kanban]', error);
    return INITIAL;
  }
}

let current: Settings | null = null;
const watchers = new Set<(settings: Settings) => void>();

/** Outside of a page there is none. */
const read = (): Settings => parse(globalThis.localStorage?.getItem(KEY) ?? null);

/** Read at once, before anything is drawn: the page never appears with the wrong colors. */
export function settings(): Settings {
  current ??= read();
  return current;
}

function show(next: Settings): void {
  current = next;
  for (const watcher of watchers) watcher(next);
}

/** If it cannot be saved, nothing changes, and it throws. */
export function changeSettings(change: Partial<Settings>): void {
  // Another tab may have just changed something else.
  const next = { ...read(), ...change };
  const changed = Object.entries(next).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(INITIAL[name as keyof Settings]));
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(changed)));
  show(next);
}

export function resetSettings(): void {
  localStorage.removeItem(KEY);
  show(INITIAL);
}

const fromOtherTab = ({ key, newValue }: StorageEvent): void => {
  // Null when everything was cleared.
  if (key === KEY || key === null) show(parse(key === null ? null : newValue));
};

/** Tells about every change, also from other tabs. Gives back the function to stop. */
export function watchSettings(watcher: (settings: Settings) => void): () => void {
  if (!watchers.size) addEventListener('storage', fromOtherTab);
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
    if (!watchers.size) removeEventListener('storage', fromOtherTab);
  };
}
