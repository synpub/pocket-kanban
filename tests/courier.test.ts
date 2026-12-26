import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COSTS, Pace, PACE } from '../server/core/pace';
import type { Op } from '../src/model/schema';
import type { Pending } from '../src/sync/copies';
import { Courier, COURIER_DELAYS } from '../src/sync/courier';
import type { Batch } from '../src/sync/ledger';
import { weightOf, type FromClient, type FromServer } from '../src/sync/protocol';
import type { Remote, WireEvents } from '../src/sync/remote';
import { replicaOf, type Replica } from '../src/sync/replica';
import { NO_STACKS } from '../src/sync/stacks';
import { BOARD, id, sample, USER } from './helpers';

const HOUR = 3_600_000;
const pendingOf = (n: number, name: string, ...ops: readonly Op[]): Pending => ({ n, batch: { id: id(name), kind: 'do', ops }, at: 0 });
const title = (text: string): Op => ({ t: 'card.set', id: id('card'), title: text });

/** A server that says hello, and then does as it is told. */
class FakeRemote implements Remote {
  opened = 0;
  readonly sent: (readonly Batch[])[] = [];
  events: WireEvents | null = null;
  onSend: (batches: readonly Batch[]) => void = () => {};
  mayGreet = (): boolean => true;

  connect(events: WireEvents) {
    this.opened += 1;
    this.events = events;
    return Promise.resolve({
      send: (text: string) => {
        if (text === 'ping') return queueMicrotask(() => events.onText('pong'));
        const message = JSON.parse(text) as FromClient;
        queueMicrotask(() => {
          if (message.t === 'send') {
            this.sent.push(message.batches);
            this.onSend(message.batches);
          } else if (this.mayGreet()) this.say({ t: 'welcome', generation: 'g', rights: 'edit', rows: [] });
          else events.onClose(1013);
        });
      },
      close: () => {},
    });
  }

  say(message: FromServer): void { this.events!.onText(JSON.stringify(message)); }
  upload() { return Promise.resolve(); }
  download() { return Promise.resolve(null); }
  history() { return Promise.resolve({ rows: [], next: null }); }
}

let remote: FakeRemote;
let replica: Replica;
let courier: Courier;

function open(...pending: readonly Pending[]): void {
  replica = replicaOf({ server: '', user: USER, board: BOARD, generation: 'g', rights: 'edit', state: sample(), seq: 10, stacks: NO_STACKS }, pending);
  courier = new Courier(remote, {
    replica: () => replica, readFile: () => Promise.resolve(null), onWhole: () => true, onTrouble: () => {},
    onMessage: (message) => {
      const done = message.t === 'nothing' && message.why !== 'full' ? [message.batch] : message.t === 'news' ? message.rows.map(({ batch }) => batch) : [];
      replica = { ...replica, pending: replica.pending.filter(({ batch }) => !done.includes(batch.id)) };
      return true;
    },
  }, COURIER_DELAYS);
}
const add = (pending: Pending): void => {
  replica = { ...replica, pending: [...replica.pending, pending] };
  courier.wake();
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 1) });
  remote = new FakeRemote();
});
afterEach(() => {
  courier.close();
  vi.useRealTimers();
});

describe('what is sent', () => {
  it('waits for the answer to what was sent before, which it may need', async () => {
    open(pendingOf(1, 'one', title('A')));
    await vi.advanceTimersByTimeAsync(1_000);
    add(pendingOf(2, 'two', title('B')));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(remote.sent.map((batches) => batches.map((batch) => batch.id))).toEqual([[id('one')]]);
    // There was no space: both wait, and then leave in the same order.
    remote.say({ t: 'nothing', batch: id('one'), why: 'full' });
    await vi.advanceTimersByTimeAsync(COURIER_DELAYS.full - 1_000);
    expect(remote.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(remote.sent[1]!.map((batch) => batch.id)).toEqual([id('one'), id('two')]);
    remote.say({ t: 'nothing', batch: id('one') });
    remote.say({ t: 'nothing', batch: id('two') });
    add(pendingOf(3, 'three', title('C')));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(remote.sent[2]!.map((batch) => batch.id)).toEqual([id('three')]);
  });

  it('goes through also after going too fast, however big it is', async () => {
    const pace = new Pace(() => Date.now());
    pace.allows('me', PACE.burst);
    remote.mayGreet = () => pace.allows('me', COSTS.hello);
    remote.onSend = (batches) => {
      if (!pace.allows('me', batches.reduce((sum, batch) => sum + weightOf(batch), 0) / 5)) return remote.events!.onClose(1013);
      batches.forEach((batch) => remote.say({ t: 'nothing', batch: batch.id }));
    };
    open(pendingOf(1, 'big', ...Array.from({ length: 5_990 }, (): Op => ({ t: 'card.move', id: id('card'), col: id('col'), pos: 'a0' }))));
    await vi.advanceTimersByTimeAsync(HOUR / 6);
    expect(replica.pending).toEqual([]);
  });

  it('is tried again less and less often, if the server fails each time', async () => {
    remote.onSend = () => remote.events!.onClose(1011);
    open(pendingOf(1, 'one', title('A')));
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(remote.opened).toBeGreaterThan(50);
    expect(remote.opened).toBeLessThan(150);
  });
});
