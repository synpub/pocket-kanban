import type { Lost, Place } from './copies';
import type { Remote } from './remote';
import { SharedSession, type SessionDelays } from './shared-session';
import type { Status } from './status';

export interface VisitEvents {
  readonly onError: (error: unknown) => void;
  readonly onLost: (lost: readonly Lost[]) => void;
  readonly onOver: (why: 'signed-out' | 'ended', lost: readonly Lost[]) => void;
}

/**
 * `done`: all that was here has been sent, and the copy is up to date. `full`: there is no space left for what is here.
 * `later`: the server cannot be reached, and it would be the same for the other boards. `slow`: nobody knows. `ended`: the
 * board is no longer accessible.
 */
export type Outcome = 'done' | 'full' | 'later' | 'slow' | 'ended';
export interface Visit {
  readonly outcome: Promise<Outcome>;
  /** Before the end, too. */
  readonly leave: () => Promise<void>;
}

const LATER: readonly Status['kind'][] = ['offline', 'server', 'daily-limit', 'outdated'];
/** Another tab may have the board, and be waiting too. */
const PATIENCE = 30_000;

/** Opens a board only for the time to send what is waiting, and to receive what is new. */
export function visit(place: Place, remote: Remote, delays: SessionDelays, events: VisitEvents, patience = PATIENCE): Visit {
  const { promise, resolve } = Promise.withResolvers<Outcome>();
  const look = (): void => {
    const { kind } = session.status;
    if (LATER.includes(kind)) resolve('later');
    // The first time, the connection is there before the board.
    else if (!session.state) return;
    else if (kind === 'full') resolve('full');
    else if (kind === 'synced' || kind === 'read-only') resolve('done');
  };
  const session: SharedSession = new SharedSession(place, remote, {
    onStepRefused: () => {}, onRestored: () => {}, onError: events.onError, onLost: events.onLost,
    onChange: look, onStatus: look,
    onOver: (why, lost) => {
      resolve(why === 'ended' ? 'ended' : 'later');
      events.onOver(why, lost);
    },
  }, delays);
  const timer = setTimeout(() => resolve('slow'), patience);
  let left: Promise<void> | null = null;
  const leave = (): Promise<void> => {
    clearTimeout(timer);
    resolve('slow');
    return (left ??= session.close());
  };
  return { outcome: promise, leave };
}
