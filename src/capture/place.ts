import * as v from 'valibot';
import { browser } from 'wxt/browser';

/** Where the last card was put from the popup. */
export interface CardPlace {
  readonly board: string;
  readonly col: string;
}

const KEY = 'lastPlace';
const PlaceSchema = v.object({ board: v.string(), col: v.string() });

export async function lastPlace(): Promise<CardPlace | null> {
  try {
    const result = v.safeParse(PlaceSchema, (await browser.storage.local.get(KEY))[KEY]);
    return result.success ? result.output : null;
  } catch (error) {
    // Only a convenience: the first column will do.
    console.warn('[Pocket Kanban]', error);
    return null;
  }
}

export async function rememberPlace({ board, col }: CardPlace): Promise<void> {
  try {
    await browser.storage.local.set({ [KEY]: { board, col } });
  } catch (error) {
    console.warn('[Pocket Kanban]', error);
  }
}
