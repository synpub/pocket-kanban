import { CLOSED } from '../../src/sync/protocol';
import { LASTS, SERVER_LIMITS } from './limits';
import type { Db } from './ports';
import { newSecret } from './secrets';

/** Who has a line open: a page, or an extension, that wants to know at once when there is something new for them (F2-283). */
export interface Listener {
  readonly user: string;
  readonly session: string;
  /** After this time it needs another ticket, and so a session that is still open. */
  readonly until: number;
}

export interface Line {
  readonly listener: Listener;
  send(text: string): void;
  close(code: number): void;
}

/** All that a line ever says: what there is, has to be asked for. */
export const NEWS = 'news';
/** As for the boards: the client opens another one at once. */
const AGAIN = 1012;

/** The lines are of the platform, and stay open while the Org sleeps. Only the tickets are here. */
export class Lines {
  readonly #open: () => readonly Line[];
  readonly #now: () => number;
  readonly #tickets = new Map<string, Listener>();

  constructor(open: () => readonly Line[], now: () => number) {
    this.#open = open;
    this.#now = now;
  }

  ticket(user: string, session: string): string {
    const now = this.#now();
    for (const [ticket, { until }] of this.#tickets) if (until <= now) this.#tickets.delete(ticket);
    const mine = [...this.#tickets].filter(([, listener]) => listener.user === user);
    mine.slice(0, Math.max(0, mine.length + 1 - SERVER_LIMITS.connections)).forEach(([ticket]) => this.#tickets.delete(ticket));
    const ticket = newSecret();
    this.#tickets.set(ticket, { user, session, until: now + LASTS.ticket });
    return ticket;
  }

  /** Once, and for a short time, as for the boards (F2-264). */
  admit(ticket: string): Listener | null {
    const now = this.#now();
    const found = this.#tickets.get(ticket);
    this.#tickets.delete(ticket);
    if (!found || found.until <= now || this.#open().filter(({ listener }) => listener.user === found.user).length >= SERVER_LIMITS.connections) return null;
    return { ...found, until: now + LASTS.connection };
  }

  ring(users: ReadonlySet<string>): void {
    if (!users.size) return;
    for (const line of this.#open()) {
      if (line.listener.until <= this.#now()) line.close(AGAIN);
      else if (users.has(line.listener.user)) line.send(NEWS);
    }
  }

  /** Whoever is no longer signed in has nothing to hear. */
  hangUp(db: Db): void {
    const ended = new Set(db.all<{ id: string }>('DELETE FROM ended_sessions RETURNING id').map(({ id }) => id));
    if (!ended.size) return;
    for (const [ticket, { session }] of this.#tickets) if (ended.has(session)) this.#tickets.delete(ticket);
    for (const line of this.#open()) if (ended.has(line.listener.session)) line.close(CLOSED.signedOut);
  }
}
