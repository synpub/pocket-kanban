import { CLOSED } from './protocol';
import { Unreachable, type Remote, type Trouble, type Wire } from './remote';

/** In milliseconds. The tests have less patience. */
export interface Delays {
  /** Before trying again: a little longer each time. */
  readonly retry: readonly number[];
  /** To know whether the other side is still there. The server answers without waking up. */
  readonly ping: number;
  readonly pong: number;
}

export const LINK_DELAYS: Delays = { retry: [500, 2_000, 5_000, 15_000, 30_000, 60_000], ping: 30_000, pong: 10_000 };

const TROUBLE: Readonly<Record<number, Trouble>> = {
  [CLOSED.signedOut]: 'signed-out', [CLOSED.noAccess]: 'ended', [CLOSED.deleted]: 'ended', [CLOSED.outdated]: 'outdated',
};
const LAST: ReadonlySet<Trouble> = new Set(['signed-out', 'ended', 'outdated']);
const isLast = (trouble: Trouble): boolean => LAST.has(trouble);

export interface LinkEvents {
  /** Connected: the first message is up to who listens. */
  readonly onOpen: () => void;
  readonly onText: (text: string) => void;
  /** Not connected. It goes on trying, unless this is one of the troubles that trying does not solve. */
  readonly onTrouble: (trouble: Trouble) => void;
}

/** Keeps one connection to a server open, whatever happens to the network. */
export class Link {
  readonly #remote: Pick<Remote, 'connect'>;
  readonly #events: LinkEvents;
  readonly #delays: Delays;
  #wire: Wire | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #failures = 0;
  /** Goes up at each connection: what arrives from those before no longer counts. */
  #turn = 0;
  #closed = false;

  constructor(remote: Pick<Remote, 'connect'>, events: LinkEvents, delays: Delays = LINK_DELAYS) {
    this.#remote = remote;
    this.#events = events;
    this.#delays = delays;
    void this.#connect();
  }

  get isOpen(): boolean { return this.#wire !== null; }

  send(text: string): void { this.#wire?.send(text); }

  /** The connection is good: the next failure is the first one again. */
  settled(): void { this.#failures = 0; }

  /** Something suggests that it may work now, such as the network coming back. */
  hurry(): void {
    if (this.#closed || this.#wire || this.#timer === undefined) return;
    this.#failures = 0;
    void this.#connect();
  }

  /** Closes this connection, which is no good, and opens another one. */
  restart(why: Trouble = 'server'): void {
    const wire = this.#wire;
    this.#lost(why);
    wire?.close();
  }

  /** There is no network: without this, only the next ping would find out. */
  cut(): void { if (this.#wire) this.restart('offline'); }

  close(): void {
    this.#closed = true;
    this.#turn += 1;
    clearTimeout(this.#timer);
    this.#wire?.close();
    this.#wire = null;
  }

  async #connect(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const turn = ++this.#turn;
    const isNow = (): boolean => turn === this.#turn;
    // Something may arrive, or it may close, before we are told that it is open.
    const early: (() => void)[] = [];
    let open = false;
    const inOrder = (event: () => void): void => { if (open) event(); else early.push(event); };
    try {
      const wire = await this.#remote.connect({
        onText: (text) => inOrder(() => { if (isNow()) this.#receive(text); }),
        onClose: (code) => inOrder(() => { if (isNow()) this.#lost(TROUBLE[code] ?? 'server'); }),
      });
      if (!isNow()) return wire.close();
      this.#wire = wire;
      open = true;
      this.#watch();
      this.#events.onOpen();
      early.forEach((event) => event());
    } catch (error) {
      if (isNow()) this.#lost(error instanceof Unreachable ? error.trouble : 'server');
    }
  }

  #receive(text: string): void {
    this.#watch();
    if (text !== 'pong') this.#events.onText(text);
  }

  /** From the last sign of life. */
  #watch(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#wire?.send('ping');
      this.#timer = setTimeout(() => this.restart(), this.#delays.pong);
    }, this.#delays.ping);
  }

  #lost(trouble: Trouble): void {
    if (this.#closed) return;
    this.#turn += 1;
    this.#wire = null;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!isLast(trouble)) {
      const { retry } = this.#delays;
      const wait = retry[Math.min(this.#failures, retry.length - 1)]!;
      this.#failures += 1;
      // Not all at the same time, when it is the server that comes back.
      this.#timer = setTimeout(() => void this.#connect(), wait * (0.5 + Math.random() / 2));
    }
    this.#events.onTrouble(trouble);
  }
}
