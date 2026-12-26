import type { Lost, Pending, Place } from './copies';
import type { FromServer } from './protocol';
import type { Status } from './status';

/** What the tabs that show the same board tell each other. Only one of them talks with the server (F2-257). */
export type TabMessage =
  /** Something was done in a tab, and is in the database. */
  | { readonly t: 'pending'; readonly pending: Pending }
  /** From the server, for everybody. */
  | { readonly t: 'server'; readonly message: Extract<FromServer, { t: 'news' | 'nothing' | 'rights' }> }
  /** What the server has confirmed is in the database: read it again. */
  | { readonly t: 'saved' }
  /** A tab that has just opened, or has missed something, asks for it. */
  | { readonly t: 'behind' }
  | { readonly t: 'status'; readonly status: Status }
  | { readonly t: 'lost'; readonly lost: readonly Lost[] }
  /** This step could not be done: it is up to the tab where it was asked for to say so. */
  | { readonly t: 'step-refused'; readonly batch: string }
  | { readonly t: 'over'; readonly why: 'signed-out' | 'ended' };

export interface TabEvents {
  readonly onMessage: (message: TabMessage) => void;
  /** From now on it is up to this tab, until it closes. */
  readonly onLead: () => void;
}

/** The tabs of this browser that show one board. */
export class Tabs {
  readonly #channel: BroadcastChannel;
  readonly #stop = new AbortController();
  #release: () => void = () => {};

  constructor({ server, user, board }: Place, { onMessage, onLead }: TabEvents) {
    const name = `pocket-kanban ${JSON.stringify([server, user, board])}`;
    this.#channel = new BroadcastChannel(name);
    this.#channel.onmessage = ({ data }: MessageEvent<TabMessage>) => { if (!this.#stop.signal.aborted) onMessage(data); };
    // Whoever has it keeps it as long as the tab is open. Then the browser gives it to the next one.
    navigator.locks.request(name, { signal: this.#stop.signal }, () => new Promise<void>((resolve) => {
      if (this.#stop.signal.aborted) return resolve();
      this.#release = resolve;
      onLead();
    })).catch(() => undefined);
  }

  tell(message: TabMessage): void { if (!this.#stop.signal.aborted) this.#channel.postMessage(message); }

  close(): void {
    this.#stop.abort();
    this.#release();
    this.#channel.close();
  }
}
