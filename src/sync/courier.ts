import { contentsOf, type LostWhy, type Pending } from './copies';
import { makesSpace } from './ledger';
import { Link, LINK_DELAYS, type Delays } from './link';
import type { Piece } from './pieces';
import { BATCHES, MESSAGE, PROTOCOL, readFromServer, weightOf, WHOLE, WORK, type FromClient, type FromServer, type Whole } from './protocol';
import { FileRefused, Unreachable, type Remote, type Trouble } from './remote';
import { isFree, type Replica } from './replica';

export interface CourierDelays extends Delays {
  /** Between a message and the next: the changes made meanwhile leave together (F2-253). */
  readonly send: number;
  /** Before trying again, if the server had no space left. */
  readonly full: number;
}

export const COURIER_DELAYS: CourierDelays = { ...LINK_DELAYS, send: 300, full: 5 * 60_000 };

export interface CourierHost {
  readonly replica: () => Replica;
  readonly readFile: (sha: string) => Promise<Blob | null>;
  /** False if something is missing in between. */
  readonly onMessage: (message: Extract<FromServer, { t: 'news' | 'nothing' | 'rights' }>) => boolean;
  /** False if it is damaged. */
  readonly onWhole: (whole: Whole, pieces: readonly Piece[]) => boolean;
  /** Null when all is well. */
  readonly onTrouble: (trouble: Trouble | null) => void;
}

/** The server keeps for a day what no board needs. */
const UPLOADED = 12 * 3_600_000;

const sizeOf = ({ batch }: Pending): number => JSON.stringify(batch).length;

/** Talks with the server of a board, for all the tabs: sends what is pending, in order, and passes on what arrives. */
export class Courier {
  readonly #remote: Remote;
  readonly #host: CourierHost;
  readonly #delays: CourierDelays;
  readonly #link: Link;
  /** Sent, and not answered yet. Until then nothing else is sent: it may depend on something that has to wait. */
  #sent = new Set<string>();
  /** When each file was sent. */
  #uploaded = new Map<string, number>();
  readonly #refusedFiles = new Map<string, LostWhy>();
  #ready = false;
  #whole: { readonly head: Whole; readonly pieces: Piece[]; size: number } | null = null;
  /** Has already asked again after something went missing. */
  #retried = false;
  #sending = false;
  #sentAt = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #fullTimer: ReturnType<typeof setTimeout> | undefined;
  #closed = false;

  constructor(remote: Remote, host: CourierHost, delays: CourierDelays = COURIER_DELAYS) {
    this.#remote = remote;
    this.#host = host;
    this.#delays = delays;
    this.#link = new Link(remote, {
      onOpen: () => {
        this.#uploaded = new Map();
        this.#stopWaiting();
        this.#retried = false;
        this.#hello();
      },
      onText: (text) => this.#receive(text),
      onTrouble: (trouble) => {
        this.#ready = false;
        host.onTrouble(trouble);
      },
    }, delays);
  }

  /** Why a file of this batch could not be sent. */
  fileTrouble(batch: string): LostWhy | undefined { return this.#refusedFiles.get(batch); }

  hurry(): void { this.#link.hurry(); }
  cut(): void { this.#link.cut(); }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
    clearTimeout(this.#fullTimer);
    this.#link.close();
  }

  #tell(message: FromClient): void { this.#link.send(JSON.stringify(message)); }

  /** With `whole`, as if the board had never been here. */
  #hello(whole = false): void {
    const { generation, confirmed, pending } = this.#host.replica();
    this.#ready = false;
    this.#whole = null;
    // An answer that arrives before the one to this does not count. What was sent twice is applied once.
    this.#sent = new Set();
    this.#tell({
      t: 'hello', v: PROTOCOL, generation: whole ? null : generation, after: whole || generation === null ? 0 : confirmed.seq,
      pending: pending.slice(0, BATCHES).map(({ batch }) => batch.id),
    });
  }

  /** The version of the server is another one, or it makes no sense: trying again would be useless. */
  #giveUp(): void {
    this.#ready = false;
    this.#link.close();
    this.#host.onTrouble('outdated');
  }

  #askAgain(): void {
    const whole = this.#retried;
    this.#retried = true;
    this.#hello(whole);
  }

  #isReady(): void {
    this.#ready = true;
    this.#retried = false;
    // With something to send, only its answer tells that all is well: otherwise, if it failed each time, it would be tried again without a pause.
    if (!this.#host.replica().pending.length) this.#link.settled();
    this.#host.onTrouble(null);
    this.wake();
  }

  #receive(text: string): void {
    const message = readFromServer(text);
    if (!message) return this.#giveUp();
    switch (message.t) {
      case 'welcome': {
        const { generation, rights, rows } = message;
        const good = generation === this.#host.replica().generation && this.#host.onMessage({ t: 'rights', rights }) && (!rows.length || this.#host.onMessage({ t: 'news', rows }));
        return good ? this.#isReady() : this.#askAgain();
      }
      case 'whole':
        this.#whole = { head: message, pieces: [], size: 0 };
        return;
      case 'part': {
        if (!this.#whole) return;
        const { head, pieces } = this.#whole;
        pieces.push(message);
        this.#whole.size += text.length;
        const isTooMuch = this.#whole.size > WHOLE;
        if (!isTooMuch && pieces.length < head.parts) return;
        this.#whole = null;
        if (isTooMuch) return this.#giveUp();
        return this.#host.onWhole(head, pieces) ? this.#isReady() : this.#giveUp();
      }
      default: {
        // Until the answer to `hello` is here, what arrives is in it.
        if (!this.#ready) return;
        if (message.t === 'nothing' && message.why === 'full') this.#tryLater();
        if (!this.#host.onMessage(message)) return this.#askAgain();
        this.#answered(message);
      }
    }
  }

  #answered(message: FromServer): void {
    const batches = message.t === 'news' ? message.rows.map(({ batch }) => batch) : message.t === 'nothing' ? [message.batch] : [];
    const ours = batches.filter((batch) => this.#sent.delete(batch));
    if (!ours.length) return;
    this.#link.settled();
    // Something of ours went through: there may be space for the rest.
    if (message.t === 'news') this.#stopWaiting();
    if (!this.#sent.size) this.wake();
  }

  /** There is no space: everything waits, in order, except for what makes some. */
  get #isWaiting(): boolean { return this.#fullTimer !== undefined; }

  #tryLater(): void {
    this.#fullTimer ??= setTimeout(() => {
      this.#stopWaiting();
      this.wake();
    }, this.#delays.full);
  }

  #stopWaiting(): void {
    clearTimeout(this.#fullTimer);
    this.#fullTimer = undefined;
  }

  /** There may be something to send. */
  wake(): void {
    if (this.#timer !== undefined || this.#closed) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#send();
    }, Math.max(0, this.#sentAt + this.#delays.send - Date.now()));
  }

  #next(): readonly Pending[] {
    let [size, work] = [0, 0];
    const replica = this.#host.replica();
    const next = replica.pending.filter((pending) => !this.#isWaiting || (makesSpace(pending.batch) && isFree(replica, pending)));
    return next.slice(0, BATCHES).filter((pending, n) => {
      // The first one always fits: it was checked when it was made.
      size += sizeOf(pending) + 1;
      work += weightOf(pending.batch);
      return n === 0 || (size < MESSAGE - 1_000 && work <= WORK);
    });
  }

  async #send(): Promise<void> {
    if (this.#sending || !this.#ready || this.#sent.size) return;
    const next = this.#next();
    if (!next.length) return;
    this.#sending = true;
    const sent = this.#sent;
    try {
      for (const pending of next) await this.#upload(pending);
      // Meanwhile the connection may have been replaced by another, where nothing has been sent yet.
      if (this.#ready && sent === this.#sent && (!this.#isWaiting || next.every(({ batch }) => makesSpace(batch)))) {
        next.forEach(({ batch }) => sent.add(batch.id));
        this.#sentAt = Date.now();
        this.#tell({ t: 'send', batches: next.map(({ batch }) => batch) });
      }
    } catch (error) {
      if (!(error instanceof Unreachable)) console.error('[Pocket Kanban]', error);
      // Whatever it is, opening the connection again tells.
      if (this.#ready) this.#link.restart();
    } finally {
      this.#sending = false;
    }
    if (this.#ready && !this.#sent.size) this.wake();
  }

  /** The content first, and the op after (F2-278). */
  async #upload({ batch }: Pending): Promise<void> {
    for (const sha of contentsOf(batch)) {
      if (Date.now() - (this.#uploaded.get(sha) ?? 0) < UPLOADED) continue;
      const content = await this.#host.readFile(sha);
      if (!content) continue;
      try {
        await this.#remote.upload(sha, content);
        this.#uploaded.set(sha, Date.now());
      } catch (error) {
        if (!(error instanceof FileRefused)) throw error;
        // The change goes on: the rest of it may be good, and the server will say that the file is not there.
        this.#refusedFiles.set(batch.id, error.why);
      }
    }
  }
}
