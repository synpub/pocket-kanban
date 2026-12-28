import * as fc from 'fast-check';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newId } from '../../src/model/ids';
import type { Op } from '../../src/model/schema';
import type { Pending } from '../../src/sync/copies';
import { Courier } from '../../src/sync/courier';
import { logOps } from '../../src/history/entry';
import { emptyState } from '../../src/model/state';
import { assemble } from '../../src/sync/pieces';
import type { Remote, WireEvents } from '../../src/sync/remote';
import { Unreachable } from '../../src/sync/remote';
import { add, attempt, emptyReplica, receiveNothing, receiveRows, receiveWhole, withRights, type Followed, type Replica, type Settled } from '../../src/sync/replica';
import type { LogRow } from '../../src/sync/rows';
import { anyOp, START } from '../../tests/arbitraries';
import { readPieces } from '../core/board/state-store';
import { readStacks } from '../core/board/stacks-store';
import { World, type Socket } from './world';

const BOARD = 'board00000000000';
const PEOPLE = ['u:person000001', 'u:person000002', 'u:person000003'] as const;
const DELAYS = { retry: [10], ping: 60_000, pong: 1_000, send: 5, full: 1_000 };

/** A browser: the real code, on a network where everything waits until it is told to go on. */
class Client {
  replica: Replica;
  readonly settled: Settled[] = [];
  readonly made: Pending[] = [];
  socket: Socket | null = null;
  online = true;
  readonly toServer: string[] = [];
  readonly toClient: string[] = [];
  readonly courier: Courier;
  private events: WireEvents | null = null;

  constructor(readonly user: string, world: World) {
    this.replica = emptyReplica(user, BOARD);
    const remote: Remote = {
      connect: async (events) => {
        if (!this.online) throw new Unreachable('offline');
        const socket = world.connect(BOARD, world.home(BOARD).board.ticket({ user, session: newId() }))!;
        this.socket = socket;
        this.events = events;
        this.toServer.length = this.toClient.length = 0;
        socket.onMessage = (text) => { this.toClient.push(text); };
        return { send: (text) => { if (socket.isOpen) this.toServer.push(text); }, close: () => this.drop(false) };
      },
      upload: () => Promise.resolve(), download: () => Promise.resolve(null), history: () => Promise.reject(new Error('no')),
    };
    const take = (followed: Followed | null): boolean => {
      if (!followed) return false;
      this.replica = followed.replica;
      this.settled.push(...followed.settled);
      return true;
    };
    this.courier = new Courier(remote, {
      replica: () => this.replica,
      readFile: () => Promise.resolve(null),
      onMessage: (message) => take(message.t === 'rights' ? { replica: withRights(this.replica, message.rights), settled: [] } : message.t === 'nothing' ? receiveNothing(this.replica, message) : receiveRows(this.replica, message.rows)),
      onWhole: (whole, pieces) => take(receiveWhole(this.replica, whole, pieces)),
      onTrouble: () => {},
    }, DELAYS);
  }

  private queue(batch: Pending['batch'], now: number): void {
    const pending = { n: this.made.length + 1, batch, at: now };
    this.made.push(pending);
    this.replica = add(this.replica, [pending]);
    this.courier.wake();
  }

  change(ops: readonly Op[], now: number): void {
    if (this.replica.generation === null) return;
    const batch = { id: newId(), kind: 'do', ops } as const;
    if (attempt(this.replica, { n: 0, batch, at: now }).entries.length) this.queue(batch, now);
  }

  step(kind: 'undo' | 'redo', now: number): void {
    const action = this.replica.shown.stacks[kind].at(-1);
    if (action) this.queue({ id: newId(), kind, target: action[0]!.batch }, now);
  }

  async deliver(count: number, twice = false): Promise<void> {
    for (const text of this.toServer.splice(0, count)) {
      await this.socket!.tell(text);
      if (twice && text.includes('"t":"send"')) await this.socket!.tell(text);
    }
  }

  receive(count: number): void { for (const text of this.toClient.splice(0, count)) this.events?.onText(text); }

  drop(tell = true): void {
    this.socket?.close(1006);
    this.socket = null;
    this.toServer.length = this.toClient.length = 0;
    if (tell) this.events?.onClose(1006);
  }

  /** Everything that is on its way arrives, until nothing more happens. */
  get isQuiet(): boolean { return !this.toServer.length && !this.toClient.length && !this.replica.pending.length && this.replica.generation !== null; }
}

type Command = (clients: readonly Client[], world: World, clock: { now: number }) => void | Promise<void>;
const who = fc.nat({ max: PEOPLE.length - 1 });
const few = fc.integer({ min: 1, max: 4 });
/** The same few cards and columns over and over: what one does gets in the way of the others. */
const command: fc.Arbitrary<Command> = fc.oneof(
  { weight: 8, arbitrary: fc.tuple(who, fc.array(anyOp, { minLength: 1, maxLength: 4 })).map(([n, ops]): Command => (clients, _, { now }) => clients[n]!.change(ops as Op[], now)) },
  { weight: 3, arbitrary: fc.tuple(who, fc.constantFrom('undo' as const, 'redo' as const)).map(([n, kind]): Command => (clients, _, { now }) => clients[n]!.step(kind, now)) },
  { weight: 4, arbitrary: fc.tuple(who, few, fc.boolean()).map(([n, count, twice]): Command => (clients) => clients[n]!.deliver(count, twice)) },
  { weight: 4, arbitrary: fc.tuple(who, few).map(([n, count]): Command => (clients) => clients[n]!.receive(count)) },
  { weight: 4, arbitrary: fc.constant<Command>(async () => { await vi.advanceTimersByTimeAsync(10); }) },
  { weight: 1, arbitrary: who.map((n): Command => (clients) => clients[n]!.drop()) },
  { weight: 1, arbitrary: fc.tuple(who, fc.boolean()).map(([n, online]): Command => (clients) => {
    clients[n]!.online = online;
    if (!online) clients[n]!.drop();
  }) },
  { weight: 1, arbitrary: fc.constant<Command>((_, world) => world.restart(BOARD)) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 600_000 }).map((time): Command => (_, __, clock) => { clock.now += time; }) },
);

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

async function settle(clients: readonly Client[]): Promise<void> {
  clients.forEach((client) => { client.online = true; });
  for (let turn = 0; turn < 500; turn += 1) {
    await vi.advanceTimersByTimeAsync(20);
    for (const client of clients) await client.deliver(100);
    for (const client of clients) client.receive(100);
    if (turn > 3 && clients.every(({ isQuiet }) => isQuiet)) return;
  }
  throw new Error('It never ends');
}

it('whatever happens on the way, everybody ends up with the board of the server, and nothing is applied twice', async () => {
  let applied = 0;
  let refused = 0;
  await fc.assert(fc.asyncProperty(fc.array(command, { minLength: 10, maxLength: 80, size: 'max' }), async (commands) => {
    const clock = { now: Date.UTC(2027, 0, 1) };
    const world = new World(() => clock.now, { copy: () => {}, space: () => true, boardSpace: () => true, hear: () => {} });
    world.home(BOARD).board.tell(BOARD, {
      version: 1, start: { by: PEOPLE[0], name: 'Shared', description: '', color: null }, erased: [], ended: [],
      people: PEOPLE.map((id, n) => ({ id, name: `Person ${n}`, nickname: `person${n}`, rights: n === 0 ? 'admin' : 'edit' })),
    });
    const clients = PEOPLE.map((user) => new Client(user, world));
    await settle(clients);
    clients[0]!.change(START.map(([op]) => op as Op), clock.now);
    await settle(clients);
    for (const each of commands) await each(clients, world, clock);
    await settle(clients);

    const { db } = world.home(BOARD);
    const state = assemble(BOARD, readPieces(db));
    for (const client of clients) {
      expect(client.replica.confirmed.state).toEqual(state);
      expect(client.replica.shown.state).toEqual(state);
      const ids = ({ undo, redo }: Replica['confirmed']['stacks']) => [undo, redo].map((actions) => actions.map((action) => [action[0]!.batch, action.map(({ op, undo, quiet }) => ({ op, undo, quiet }))]));
      expect(ids(client.replica.confirmed.stacks)).toEqual(ids(readStacks(db, BOARD, client.user)));
      // Every change got one answer.
      expect(client.settled.map(({ pending }) => pending.batch.id).sort()).toEqual(client.made.map(({ batch }) => batch.id).sort());
      refused += client.settled.filter(({ why, refused: skipped }) => why ?? skipped).length;
    }
    const rows = db.all<{ text: string }>('SELECT group_concat(text, \'\') AS text FROM (SELECT seq, text FROM log ORDER BY seq, n) GROUP BY seq ORDER BY seq').map(({ text }) => JSON.parse(text) as LogRow);
    expect(new Set(rows.map(({ batch }) => batch)).size).toBe(rows.length);
    applied += rows.length;
    // The log alone gives the same board, unless something in it was erased.
    if (rows.every(({ entries }) => entries.every(({ op }) => op))) {
      const replayed = rows.reduce((board, { entries, author, at, batch, kind }) => logOps(board, entries.map(({ op, quiet }) => ({ op: op!, quiet })), { board: BOARD, seq: 0, batch, kind, prev: null }, { author, at, shared: true }).state, emptyState(BOARD));
      expect(replayed).toEqual(state);
    }
    clients.forEach(({ courier }) => courier.close());
  }), { numRuns: 1_000 });
  // Otherwise it would prove nothing.
  expect(applied).toBeGreaterThan(1_000 * 8);
  expect(refused).toBeGreaterThan(100);
}, 60_000);
