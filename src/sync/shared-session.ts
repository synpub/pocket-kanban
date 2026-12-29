import { KanbanError } from '../errors';
import type { StepResult } from '../storage/steps';
import type { Board } from '../storage/log';
import { newId } from '../model/ids';
import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';
import { readBlob, type PreparedFile } from '../storage/blobs';
import { endShared, loadPending, loadShared, queue, saveShared } from '../storage/shared';
import type { Mark } from '../board/open-board';
import type { SessionEvents } from '../board/session';
import { contentsOf, type Lost, type Pending, type Place, type SharedCopy } from './copies';
import { Courier, COURIER_DELAYS, type CourierDelays } from './courier';
import { mustBePossible } from './possible';
import type { FromServer } from './protocol';
import { toHistory, type SharedHistory } from './shared-history';
import type { Remote, Trouble } from './remote';
import { add, attempt, emptyReplica, receiveNothing, receiveRows, receiveWhole, replicaOf, withRights, type Followed, type Replica, type Settled } from './replica';
import { statusOf, type Status } from './status';
import { Tabs, type TabMessage } from './tabs';

export interface SharedEvents extends Omit<SessionEvents, 'onDeleted'> {
  readonly onStatus: (status: Status) => void;
  /** Changes that the server has refused. They are kept until the person says that they can go. */
  readonly onLost: (lost: readonly Lost[]) => void;
  /** What was to be undone, or redone, no longer could when it reached the server. */
  readonly onStepRefused: () => void;
  /** The server was restored from a backup: what was done after it may be missing (F2-208). */
  readonly onRestored: () => void;
  /**
   * `signed-out`: everything waits here, hidden, for the same person. `ended`: the board is no longer accessible, or no
   * longer exists, and these changes were never sent (F2-263).
   */
  readonly onOver: (why: 'signed-out' | 'ended', lost: readonly Lost[]) => void;
}

export interface SessionDelays extends CourierDelays {
  /** Between what arrives from the server and when it is saved. */
  readonly save: number;
}

export const SESSION_DELAYS: SessionDelays = { ...COURIER_DELAYS, save: 1_000 };

type Shared = Extract<FromServer, { t: 'news' | 'nothing' | 'rights' }>;

/** A shared board in this tab: as `BoardSession`, but what counts is on a server (F2-250). */
export class SharedSession {
  readonly #place: Place;
  readonly #remote: Remote;
  readonly #events: SharedEvents;
  readonly #delays: SessionDelays;
  readonly #tabs: Tabs;
  #replica: Replica;
  #courier: Courier | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  readonly #opened: Promise<void>;
  #trouble: Trouble | null = null;
  #connected = false;
  #full = false;
  #status: Status = { kind: 'connecting' };
  /** From the tab that talks with the server. */
  #heard: Status | null = null;
  /** Answered by the server, and not yet written: see `saveShared`. */
  #answered: number[] = [];
  #lost: Lost[] = [];
  /** Refused, while another tab talks with the server: it is up to that one to write them, unless it closes before. */
  readonly #refused = new Map<string, Settled>();
  #saving: Promise<void> = Promise.resolve();
  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #dirty = false;
  /** Asked for in this tab, and possible as far as it knows. */
  readonly #steps = new Set<string>();
  /** What arrives while the database is being read comes after it. */
  #held: TabMessage[] | null = null;
  /** The page no longer listens. */
  #silent = false;
  #over = false;

  constructor(place: Place, remote: Remote, events: SharedEvents, delays: SessionDelays = SESSION_DELAYS) {
    this.#place = place;
    this.#remote = remote;
    this.#events = events;
    this.#delays = delays;
    this.#replica = emptyReplica(place.user, place.board);
    this.#opened = this.#reload();
    this.#tabs = new Tabs(place, { onMessage: (message) => this.#hear(message), onLead: () => void this.#lead() });
    this.#tabs.tell({ t: 'behind' });
    globalThis.addEventListener?.('online', this.#hurry);
    globalThis.addEventListener?.('offline', this.#cut);
  }

  /** When what was already here is shown, if there was something. */
  get opened(): Promise<void> { return this.#opened; }
  /** Null until the board arrives for the first time. */
  get state(): BoardState | null { return this.#replica.generation === null || this.#over ? null : this.#replica.shown.state; }
  get seq(): number { return this.#replica.shown.seq; }
  /** Without what the server has not received yet. */
  get confirmed(): Replica['confirmed'] | null { return this.state && this.#replica.confirmed; }
  get rights(): Replica['rights'] { return this.#replica.rights; }
  get status(): Status { return this.#status; }
  get can(): { readonly undo: boolean; readonly redo: boolean } {
    const { stacks } = this.#replica.shown;
    return { undo: stacks.undo.length > 0, redo: stacks.redo.length > 0 };
  }

  readonly #hurry = (): void => this.#courier?.hurry();
  readonly #cut = (): void => this.#courier?.cut();

  #stopListening(): void {
    globalThis.removeEventListener?.('online', this.#hurry);
    globalThis.removeEventListener?.('offline', this.#cut);
  }

  /** As in `BoardSession`: true if the change was accepted here. The server may still refuse it, and then `onLost` tells. */
  change(make: (state: BoardState) => readonly Op[], files: readonly PreparedFile[] = []): Promise<boolean> {
    return this.#inOrder(false, async () => {
      const state = this.#mustBeOpen();
      const ops = make(state);
      if (!ops.length) return true;
      const change = { batch: { id: newId(), kind: 'do', ops }, at: Date.now() } as const;
      if (!mustBePossible(this.#replica, change).length) return true;
      await this.#queueUp(change, files);
      return true;
    });
  }

  /** Its batch: the numbers change while others are working. */
  next(kind: 'undo' | 'redo'): Mark | null { return this.#replica.shown.stacks[kind].at(-1)?.[0]!.batch ?? null; }

  /** As in `BoardSession`. */
  step(kind: 'undo' | 'redo', only?: Mark, onDone?: () => void): Promise<StepResult | null> {
    return this.#inOrder<StepResult | null>(null, async () => {
      this.#mustBeOpen();
      const action = this.#replica.shown.stacks[kind].at(-1);
      if (!action) return { board: this.#board, outcome: 'nothing', action: [] };
      if (only !== undefined && action[0]!.batch !== only) return { board: this.#board, outcome: 'later', action: [] };
      const change = { batch: { id: newId(), kind, target: action[0]!.batch }, at: Date.now() } as const;
      const { entries, why } = attempt(this.#replica, { ...change, n: 0 });
      if (why === 'limit') throw new KanbanError('limit');
      if (why === 'read-only') return { board: this.#board, outcome: 'nothing', action: [] };
      if (!why) {
        this.#steps.add(change.batch.id);
        onDone?.();
      }
      // Also if it cannot be done: the server must know that the next time it goes on to the one before.
      await this.#queueUp(change);
      return { board: this.#board, outcome: why ? (why === 'file-gone' ? why : 'changed') : 'done', action: why || kind === 'undo' ? action : entries };
    });
  }

  /** From the last action. It is on the server: without a connection it throws `Unreachable`. */
  async history(before: number | null, count: number, card?: string): Promise<SharedHistory> {
    return toHistory(this.#place.board, await this.#remote.history(before, count, card), card);
  }

  /**
   * Null if it is gone. Those just added are still here; but what is here for another board is not used, or the server
   * could find out, from what is not asked to it, which files this computer has.
   */
  async file(sha: string): Promise<Blob | null> {
    const isOurs = this.#replica.pending.some(({ batch }) => contentsOf(batch).includes(sha));
    return (isOurs ? await readBlob(sha) : null) ?? await this.#remote.download(sha);
  }

  /** What is already here is shown again, and the connection is tried at once. */
  refresh(): Promise<void> {
    this.#hurry();
    return Promise.resolve();
  }

  /** What the server has confirmed so far no longer counts as unsent. */
  written(): Promise<void> { return this.#save(); }

  /** Everything is written down before the end. */
  async close(): Promise<void> {
    this.#silent = true;
    this.#stopListening();
    await this.#queue;
    this.#over = true;
    this.#courier?.close();
    await this.#save();
    // Only now another tab can take its place.
    this.#tabs.close();
  }

  get #board(): Board {
    const { shown: { state, seq } } = this.#replica;
    return { state, seq, canUndo: this.can.undo, canRedo: this.can.redo };
  }

  #mustBeOpen(): BoardState {
    const { state } = this;
    if (!state) throw new KanbanError('not-found');
    // Neither side knows what the other would do with it (F2-268).
    if (this.#trouble === 'outdated') throw new KanbanError('outdated');
    return state;
  }

  #inOrder<T>(failed: T, work: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      try {
        return await work();
      } catch (error) {
        this.#events.onError(error);
        return failed;
      }
    };
    const result = this.#queue.then(run);
    this.#queue = result;
    return result;
  }

  async #queueUp(change: Omit<Pending, 'n'>, files?: readonly PreparedFile[]): Promise<void> {
    const pending = await queue(this.#place, change, files);
    this.#tabs.tell({ t: 'pending', pending });
    this.#show(add(this.#replica, [pending]));
    this.#courier?.wake();
  }

  #show(replica: Replica): void {
    const before = this.#replica;
    this.#replica = replica;
    if (this.#over || this.#silent) return;
    if (replica.generation !== null && (before.generation === null || before.shown.state !== replica.shown.state || before.shown.stacks !== replica.shown.stacks || before.rights !== replica.rights)) {
      this.#events.onChange(replica.shown.state);
    }
    this.#tellStatus();
  }

  #tellStatus(): void {
    if (this.#over || this.#silent) return;
    if (!this.#courier) {
      // Only who talks with the server knows how it is doing. Without the board, it is not good news yet.
      if (this.#heard && this.#replica.generation !== null) this.#setStatus(this.#heard);
      return;
    }
    const { trouble, pending, rights } = { trouble: this.#trouble, pending: this.#replica.pending.length, rights: this.#replica.rights };
    if (trouble === 'signed-out' || trouble === 'ended') return;
    this.#setStatus(statusOf({ trouble, connected: this.#connected, full: this.#full, readOnly: rights === 'read', pending }, Date.now()));
  }

  #setStatus(status: Status): void {
    if (JSON.stringify(status) === JSON.stringify(this.#status)) return;
    this.#status = status;
    this.#events.onStatus(status);
    if (this.#courier) void this.#spreadStatus();
  }

  /** Who hears that everything has been sent looks in the database for what was refused: that must already be there. */
  async #spreadStatus(): Promise<void> {
    // What the server has just answered is still being looked at.
    await Promise.resolve();
    await this.#saving;
    if (!this.#over) this.#tabs.tell({ t: 'status', status: this.#status });
  }

  /** Reads what is in the database: at the beginning, or because another tab says that there is something newer. */
  async #reload(): Promise<void> {
    if (this.#held) return;
    this.#held = [];
    try {
      const { copy, pending } = await loadShared(this.#place);
      const now = this.#replica;
      const newer = copy && (copy.generation !== now.generation || copy.seq >= now.confirmed.seq);
      this.#show(newer ? replicaOf(copy, pending, now.settled) : add(now, pending));
    } catch (error) {
      this.#events.onError(error);
    }
    const held = this.#held;
    this.#held = null;
    held.forEach((message) => this.#hear(message));
  }

  #hear(message: TabMessage): void {
    if (this.#held) {
      this.#held.push(message);
      return;
    }
    switch (message.t) {
      case 'pending':
        this.#show(add(this.#replica, [message.pending]));
        this.#courier?.wake();
        return;
      case 'behind':
        if (this.#courier) void this.#catchUp();
        return;
      case 'saved':
        if (!this.#courier) void this.#reload();
        return;
      case 'server':
        // Nothing is written from here: who talks with the server does it.
        if (!this.#courier) {
          const followed = this.#apply(message.message);
          followed?.settled.forEach((each) => { if (each.why ?? each.refused) this.#refused.set(each.pending.batch.id, each); });
          if (!followed) this.#tabs.tell({ t: 'behind' });
        }
        return;
      case 'status':
        this.#heard = message.status;
        this.#tellStatus();
        return;
      case 'lost':
        this.#events.onLost(message.lost);
        return;
      case 'step-refused':
        if (this.#steps.has(message.batch)) this.#events.onStepRefused();
        return;
      default:
        this.#finish(message.why, []);
    }
  }

  /** Whoever asks may have left something in the database, as the popup and the service worker do. */
  async #catchUp(): Promise<void> {
    await this.#save(true);
    // Whoever takes its place will look by itself, and what is said from here is no longer true.
    if (this.#silent) return;
    try {
      const pending = await loadPending(this.#place);
      if (this.#over || this.#silent) return;
      this.#show(add(this.#replica, pending));
      this.#courier?.wake();
    } catch (error) {
      this.#events.onError(error);
    }
    this.#tabs.tell({ t: 'status', status: this.#status });
  }

  /** What the server says to all the tabs. Null if something is missing in between. */
  #apply(message: Shared): Followed | null {
    const followed = message.t === 'rights' ? { replica: withRights(this.#replica, message.rights), settled: [] }
      : message.t === 'nothing' ? receiveNothing(this.#replica, message)
      : receiveRows(this.#replica, message.rows);
    if (followed) this.#show(followed.replica);
    return followed;
  }

  /** From now on this tab talks with the server, for all of them. */
  async #lead(): Promise<void> {
    await this.#opened;
    if (this.#over) return;
    try {
      // Another tab may have closed before telling.
      const pending = await loadPending(this.#place);
      const { settled } = this.#replica;
      this.#show(add(this.#replica, pending));
      // They were answered, but the tab that talked with the server closed before writing it.
      const answered = pending.filter(({ batch }) => settled.includes(batch.id)).map((each): Settled => ({ ...this.#refused.get(each.batch.id), pending: each }));
      if (answered.length) this.#answer(answered);
      this.#refused.clear();
    } catch (error) {
      this.#events.onError(error);
    }
    if (this.#over) return;
    this.#courier = new Courier(this.#remote, {
      replica: () => this.#replica,
      readFile: readBlob,
      onMessage: (message) => {
        if (message.t === 'nothing' && message.why === 'full') this.#full = true;
        else if (message.t === 'news' && message.rows.some(({ batch }) => this.#replica.pending.some((pending) => pending.batch.id === batch))) this.#full = false;
        const followed = this.#apply(message);
        if (!followed) return false;
        this.#tabs.tell({ t: 'server', message });
        this.#answer(followed.settled);
        return true;
      },
      onWhole: (whole, pieces) => {
        const { generation } = this.#replica;
        const followed = receiveWhole(this.#replica, whole, pieces);
        if (!followed) return false;
        this.#show(followed.replica);
        this.#answer(followed.settled);
        void this.#save(true);
        if (generation !== null && generation !== whole.generation) this.#events.onRestored();
        return true;
      },
      onTrouble: (trouble) => {
        this.#trouble = trouble;
        this.#connected = trouble === null;
        if (trouble === 'signed-out' || trouble === 'ended') void this.#end(trouble);
        else this.#tellStatus();
      },
    }, this.#delays);
  }

  /** What the server has said about the changes made here. */
  #answer(settled: readonly Settled[]): void {
    const { state } = this.#replica.shown;
    const lost: Lost[] = [];
    for (const { pending, why, refused } of settled) {
      this.#answered.push(pending.n);
      if (!why && !refused) continue;
      if (pending.batch.kind !== 'do') {
        if (this.#steps.has(pending.batch.id)) this.#events.onStepRefused();
        else this.#tabs.tell({ t: 'step-refused', batch: pending.batch.id });
        continue;
      }
      const reason = this.#courier?.fileTrouble(pending.batch.id) ?? why;
      lost.push({ ...this.#place, ...pending, name: state.name, ...(reason ? { why: reason } : {}), ...(refused ? { refused } : {}) });
    }
    this.#dirty = true;
    if (lost.length) {
      this.#lost.push(...lost);
      // Written before it is told, so that it is still there if the tab closes.
      void this.#save().then(() => {
        this.#tabs.tell({ t: 'lost', lost });
        if (!this.#over) this.#events.onLost(lost);
      });
    } else {
      this.#saveTimer ??= setTimeout(() => void this.#save(), this.#delays.save);
    }
  }

  /** One at a time. With `tell`, the other tabs read it. */
  #save(tell = false): Promise<void> {
    clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    const run = async (): Promise<void> => {
      const { generation, rights, confirmed: { state, seq, stacks } } = this.#replica;
      if (generation !== null && this.#dirty) {
        const [answered, lost] = [this.#answered, this.#lost];
        [this.#answered, this.#lost, this.#dirty] = [[], [], false];
        const copy: SharedCopy = { ...this.#place, generation, rights, seq, state, stacks };
        try {
          await saveShared(copy, answered, lost);
        } catch (error) {
          // The next time they are written together with the rest.
          this.#answered.unshift(...answered);
          this.#lost.unshift(...lost);
          this.#dirty = true;
          this.#events.onError(error);
        }
      }
      if (tell) this.#tabs.tell({ t: 'saved' });
    };
    return (this.#saving = this.#saving.then(run));
  }

  async #end(why: 'signed-out' | 'ended'): Promise<void> {
    await this.#queue;
    await this.#save();
    let lost: readonly Lost[] = [];
    if (why === 'ended') {
      try {
        lost = await endShared(this.#place, this.#replica.shown.state.name);
      } catch (error) {
        this.#events.onError(error);
      }
    }
    this.#tabs.tell({ t: 'over', why });
    this.#finish(why, lost);
  }

  #finish(why: 'signed-out' | 'ended', lost: readonly Lost[]): void {
    if (this.#over) return;
    this.#over = true;
    this.#courier?.close();
    this.#tabs.close();
    this.#stopListening();
    this.#events.onOver(why, lost);
  }
}
