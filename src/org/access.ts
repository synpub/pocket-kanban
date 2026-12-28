import { browser } from 'wxt/browser';
import type { ConnectedServer } from './server-record';

/** All that the extension asks Chrome for: that address, and no other (F2-241). Chrome does not look at the port. */
const patternOf = (origin: string): string => {
  const { protocol, hostname } = new URL(origin);
  return `${protocol}//${hostname}/*`;
};

/** To be called directly in a click: otherwise Chrome does not ask. */
export const askAccess = (origin: string): Promise<boolean> => browser.permissions.request({ origins: [patternOf(origin)] });

/** The user can take it away at any time, from the pages of Chrome. */
export const hasAccess = (origin: string): Promise<boolean> => browser.permissions.contains({ origins: [patternOf(origin)] });

/** Gives it back to Chrome, unless one of the `others` is at the same address (F2-243). */
export async function returnAccess(origin: string, others: readonly Pick<ConnectedServer, 'origin'>[]): Promise<void> {
  const pattern = patternOf(origin);
  if (others.some((other) => patternOf(other.origin) === pattern)) return;
  try {
    await browser.permissions.remove({ origins: [pattern] });
  } catch (error) {
    // Chrome does not give back what an administrator has imposed.
    console.warn('[Pocket Kanban]', error);
  }
}
