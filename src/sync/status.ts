import type { Trouble } from './remote';

/** How a shared board is doing, always visible (F2-258). */
export type Status =
  | { readonly kind: 'connecting' | 'synced' | 'read-only' }
  /** `full`: there is no space left on the server. */
  | { readonly kind: 'sending' | 'full' | 'offline' | 'server' | 'outdated'; readonly pending: number }
  /** It ends at `until`. */
  | { readonly kind: 'daily-limit'; readonly pending: number; readonly until: number };

export interface Situation {
  readonly trouble: Exclude<Trouble, 'signed-out' | 'ended'> | null;
  readonly connected: boolean;
  readonly full: boolean;
  readonly readOnly: boolean;
  readonly pending: number;
}

const DAY = 24 * 60 * 60_000;

export function statusOf({ trouble, connected, full, readOnly, pending }: Situation, now: number): Status {
  if (trouble === 'daily-limit') return { kind: trouble, pending, until: (Math.floor(now / DAY) + 1) * DAY };
  if (trouble) return { kind: trouble, pending };
  if (!connected) return { kind: 'connecting' };
  if (full && pending) return { kind: 'full', pending };
  if (pending) return { kind: 'sending', pending };
  return { kind: readOnly ? 'read-only' : 'synced' };
}
