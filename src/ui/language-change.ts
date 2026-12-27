import * as v from 'valibot';
import { TAB } from '../board/tabs';

/** What a tab leaves to itself when it is loaded again in another language. */
const Left = v.object({
  /** Which tab it was. */
  tab: v.string(),
  /** Whether the settings were open. */
  settings: v.boolean(),
  board: v.nullable(v.string()),
  /** What was being typed at the end of the columns, by their ID. */
  texts: v.array(v.tuple([v.string(), v.string()])),
});
type Left = v.InferOutput<typeof Left>;

const KEY = 'before-language';

export const leave = (left: Omit<Left, 'tab'>): void => sessionStorage.setItem(KEY, JSON.stringify({ ...left, tab: TAB }));

/** How many texts are waiting in this tab. */
export function countLeft(): number {
  try {
    const result = v.safeParse(Left, JSON.parse(sessionStorage.getItem(KEY) ?? 'null'));
    return result.success ? result.output.texts.length : 0;
  } catch {
    return 0;
  }
}

/** Only once: loading the page again later has nothing to do with it. */
export function takeLeft(): Left | null {
  const text = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  try {
    const result = v.safeParse(Left, JSON.parse(text ?? 'null'));
    return result.success ? result.output : null;
  } catch {
    return null;
  }
}

let running = 0;

/** Work that loading the page again would interrupt. */
export async function working<T>(work: () => Promise<T>): Promise<T> {
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
  }
}

/** To put on the fields whose text is nowhere else until the user confirms it. */
export const UNSAVED = { 'data-unsaved': 'yes' } as const;

const isBusy = (): boolean => running > 0 || document.querySelector('dialog.modal[open]') !== null
  || [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-unsaved]')].some((field) => field.checkVisibility() && field.value.trim() !== '');

const LOOK_AGAIN_IN = 300;

/** Done when nothing would be lost, or when it is no longer `needed`. */
export async function whenFree(needed: () => boolean): Promise<void> {
  while (needed() && isBusy()) await new Promise((resolve) => { setTimeout(resolve, LOOK_AGAIN_IN); });
}
