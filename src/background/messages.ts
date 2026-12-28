import * as v from 'valibot';
import { browser } from 'wxt/browser';

/**
 * What the pages of the extension ask the service worker. Only which board, among those that it already knows: what
 * there is to send is read from the outbox, so that a page of the local boards cannot make it send anything else.
 */
export const Request = v.variant('t', [
  /** Something may have to be sent, or a server was connected or disconnected. */
  v.object({ t: v.literal('look') }),
  v.object({ t: v.literal('visit'), server: v.string(), board: v.string() }),
]);
export type Request = v.InferOutput<typeof Request>;

export const Answer = v.object({ done: v.boolean() });

/** Without waiting for what it does. */
export async function wakeWorker(): Promise<void> {
  try {
    await browser.runtime.sendMessage({ t: 'look' } satisfies Request);
  } catch (error) {
    // It looks by itself from time to time.
    console.warn('[Pocket Kanban]', error);
  }
}

/** Sends what is waiting on a board, and brings it up to date. False if it could not be done within `patience`. */
export async function visitInBackground(server: string, board: string, patience: number): Promise<boolean> {
  const { promise: tired, resolve } = Promise.withResolvers<null>();
  const timer = setTimeout(() => resolve(null), patience);
  try {
    const answer = await Promise.race([browser.runtime.sendMessage({ t: 'visit', server, board } satisfies Request) as Promise<unknown>, tired]);
    const read = v.safeParse(Answer, answer);
    return read.success && read.output.done;
  } catch (error) {
    console.warn('[Pocket Kanban]', error);
    return false;
  } finally {
    clearTimeout(timer);
  }
}
