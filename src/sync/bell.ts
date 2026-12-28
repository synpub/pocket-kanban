import type { Unread } from '../org/answers';
import { Link, LINK_DELAYS, type Delays } from './link';
import type { Remote } from './remote';

export interface BellEvents {
  readonly onUnread: (unread: Unread) => void;
  /** The person is no longer signed in. */
  readonly onOver: () => void;
  readonly onError: (error: unknown) => void;
}

/** After a failure, before asking again. */
const RETRY = 30_000;

/** Knows at once when there is something new for the person, whatever board is open (F2-283). */
export class Bell {
  readonly #link: Link;
  readonly #ask: () => Promise<Unread>;
  readonly #events: BellEvents;
  #asking = false;
  #again = false;
  #closed = false;
  readonly #retry: number;
  /** Once: then it waits for the next ring, or for the line to come back. */
  #timer: ReturnType<typeof setTimeout> | undefined;
  #retried = false;

  constructor(line: Pick<Remote, 'connect'>, ask: () => Promise<Unread>, events: BellEvents, delays: Delays = LINK_DELAYS, retry = RETRY) {
    this.#retry = retry;
    this.#ask = ask;
    this.#events = events;
    this.#link = new Link(line, {
      onOpen: () => {
        this.#link.settled();
        // Something may have been missed until now.
        void this.look();
      },
      onText: () => void this.look(),
      onTrouble: (trouble) => { if (trouble === 'signed-out') events.onOver(); },
    }, delays);
  }

  /** The server only says that there is something: what it is has to be asked. Once, however many times it rings meanwhile. */
  async look(): Promise<void> {
    this.#again = true;
    if (this.#asking) return;
    this.#asking = true;
    try {
      while (this.#again && !this.#closed) {
        this.#again = false;
        const unread = await this.#ask();
        this.#retried = false;
        if (!this.#closed) this.#events.onUnread(unread);
      }
    } catch (error) {
      if (!this.#closed) this.#failed(error);
    } finally {
      this.#asking = false;
    }
  }

  #failed(error: unknown): void {
    this.#events.onError(error);
    if (this.#retried) return;
    this.#retried = true;
    this.#timer = setTimeout(() => void this.look(), this.#retry);
  }

  /** The network is back. */
  hurry(): void { this.#link.hurry(); }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#link.close();
  }
}
