import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Op } from '../src/model/schema';
import { remoteBoard } from '../src/sync/http-remote';
import { receive, type Actor, type Ledger } from '../src/sync/ledger';
import { Link, type LinkEvents } from '../src/sync/link';
import { BATCHES, PROTOCOL, readFromClient, readFromServer, readHistoryPage } from '../src/sync/protocol';
import { FileRefused, Unreachable, type Remote, type WireEvents } from '../src/sync/remote';
import { emptyReplica, receiveNothing, receiveRows, receiveWhole, replicaOf } from '../src/sync/replica';
import { actionOf, newsOf, rowOf } from '../src/sync/rows';
import { DEPTH, find, NO_STACKS } from '../src/sync/stacks';
import { statusOf } from '../src/sync/status';
import { BOARD, id, sample, SHA, USER, USER2 } from './helpers';

const actor = (over: Partial<Actor> = {}): Actor => ({ author: USER, at: 1_000, rights: 'edit', hasContent: () => true, ...over });
const start = (): Ledger => ({ state: sample(), seq: 10, stacks: NO_STACKS });
const batch = (name: string, ...ops: readonly (Op | null)[]) => ({ id: id(name), kind: 'do', ops }) as const;
const title = (text: string): Op => ({ t: 'card.set', id: id('card'), title: text });

describe('a batch on a shared board', () => {
  it('gives numbers to its ops, and can be undone and redone by who made it', () => {
    const done = receive(start(), batch('one', title('Changed')), actor());
    expect(done.entries).toMatchObject([{ seq: 11, batch: id('one'), author: USER, at: 1_000 }]);
    expect(done.ledger).toMatchObject({ seq: 11, state: { cards: { [id('card')]: { title: 'Changed' } } } });
    const undone = receive(done.ledger, { id: id('two'), kind: 'undo', target: id('one') }, actor());
    expect(undone.ledger.state.cards).toEqual(sample().cards);
    expect([undone.ledger.stacks.undo.length, undone.ledger.stacks.redo.length]).toEqual([0, 1]);
    const redone = receive(undone.ledger, { id: id('three'), kind: 'redo', target: id('two') }, actor());
    expect(redone.ledger.state.cards[id('card')]!.title).toBe('Changed');
    expect([redone.ledger.stacks.undo.length, redone.ledger.stacks.redo.length]).toEqual([1, 0]);
  });

  it('skips what is not allowed, with the reason', () => {
    const file: Op = { t: 'file.add', card: id('card'), id: id('new'), name: 'a', mime: 'text/plain', size: 1, sha: 'c'.repeat(64) };
    const { refused, entries } = receive(start(), batch('one', null, { t: 'board.set', name: 'X' }, title('Good'), file), actor({ hasContent: () => false }));
    expect(refused).toEqual([{ n: 0, why: 'malformed' }, { n: 1, why: 'not-allowed' }, { n: 3, why: 'no-content' }]);
    expect(entries).toHaveLength(1);
    expect(receive(start(), batch('one', { t: 'board.set', name: 'X' }), actor({ rights: 'admin' })).entries).toHaveLength(1);
    expect(receive(start(), batch('one', title('No')), actor({ rights: 'read' }))).toMatchObject({ entries: [], why: 'read-only' });
  });

  it('can be undone among the last ones, also not in order', () => {
    const texts = Array.from({ length: DEPTH + 5 }, (_, n): Op => ({ t: 'comment.add', card: id('card'), id: id(`c${n}x`), text: `${n}` }));
    const { stacks } = texts.reduce((ledger, op, n) => receive(ledger, batch(`b${n}x`, op), actor()).ledger, start());
    expect(stacks.undo).toHaveLength(DEPTH);
    expect(find(stacks, 'undo', id('b4x'))).toBeNull();
    expect(find(stacks, 'undo', id('b5x'))).not.toBeNull();
  });

  it('joins the saves of a text only if nobody else has touched it', () => {
    const one = receive(start(), batch('one', title('A')), actor());
    expect(receive(one.ledger, batch('two', title('AB')), actor()).joined).not.toBeNull();
    const other = receive({ ...one.ledger, stacks: NO_STACKS }, batch('three', title('Other')), actor({ author: USER2 }));
    expect(receive({ ...other.ledger, stacks: one.ledger.stacks }, batch('four', title('ABC')), actor()).joined).toBeNull();
  });
});

describe('the protocol', () => {
  it('refuses everything else', () => {
    const hello = { t: 'hello', v: PROTOCOL, generation: null, after: 0, pending: [] };
    expect(readFromClient(JSON.stringify(hello))).toEqual(hello);
    for (const bad of ['', '{', 'null', '[]', '"ping"', JSON.stringify({ ...hello, v: PROTOCOL + 1 }), JSON.stringify({ ...hello, more: 1 }), JSON.stringify({ ...hello, after: -1 }),
      JSON.stringify({ t: 'send', batches: [{ id: 'short', kind: 'do', ops: [] }] }), JSON.stringify({ t: 'send', batches: Array(BATCHES + 1).fill({ id: id('a'), kind: 'do', ops: [] }) }),
      JSON.stringify({ t: 'send', batches: [{ id: id('a'), kind: 'undo' }] })]) {
      expect(readFromClient(bad), bad.slice(0, 80)).toBeNull();
    }
    expect(readFromClient(JSON.stringify({ t: 'send', batches: [{ id: id('a'), kind: 'do', ops: [title('A'), { t: 'x' }] }] }))).toMatchObject({ batches: [{ ops: [title('A'), null] }] });
  });

  it('does not trust the server either', () => {
    const row = { first: 1, batch: id('a'), author: USER, at: 1, kind: 'do', ops: [{ op: title('A'), quiet: false }] };
    expect(readFromServer(JSON.stringify({ t: 'news', rows: [row] }))).toEqual({ t: 'news', rows: [row] });
    for (const bad of [{ ...row, ops: [{ op: { t: 'x' }, quiet: false }] }, { ...row, author: '<script>' }, { ...row, kind: 'x' }, { ...row, extra: 1 }]) {
      expect(readFromServer(JSON.stringify({ t: 'news', rows: [bad] }))).toBeNull();
    }
    expect(readFromServer('<html>')).toBeNull();
    expect(readHistoryPage({ rows: [{}], next: null })).toBeNull();
    expect(readHistoryPage({ rows: [], next: null })).toEqual({ rows: [], next: null });
  });

  it('keeps a row as it was, except for what was erased', () => {
    const { entries } = receive(start(), batch('one', title('A')), actor());
    const row = rowOf(entries);
    expect(actionOf(BOARD, row)).toEqual(entries);
    expect(newsOf(row)).toMatchObject({ first: 11, ops: [{ op: title('A'), quiet: false }] });
    expect(newsOf({ ...row, entries: [{ ...row.entries[0]!, op: null }] })).toBeNull();
  });
});

describe('a replica', () => {
  const copy = { server: '', user: USER, board: BOARD, generation: 'g', rights: 'edit', seq: 10, state: sample(), stacks: NO_STACKS } as const;
  const news = (name: string, first: number, op: Op, author = USER2) => newsOf(rowOf(receive({ ...start(), seq: first - 1 }, batch(name, op), actor({ author })).entries))!;

  it('shows what is pending on top of what is confirmed', () => {
    const replica = replicaOf(copy, [{ n: 1, at: 5, batch: batch('mine', title('Mine')) }]);
    const followed = receiveRows(replica, [news('theirs', 11, title('Theirs'))])!;
    expect(followed.replica.confirmed.state.cards[id('card')]!.title).toBe('Theirs');
    expect(followed.replica.shown.state.cards[id('card')]!.title).toBe('Mine');
    expect(followed.settled).toEqual([]);
  });

  it('notices what is missing, ignores what it knows, and does not accept what makes no sense', () => {
    const replica = replicaOf(copy, []);
    expect(receiveRows(replica, [news('late', 12, title('Late'))])).toBeNull();
    expect(receiveRows(replica, [news('old', 9, title('Old'))])!.replica.confirmed.seq).toBe(10);
    expect(receiveRows(replica, [{ ...news('odd', 11, title('Odd')), ops: [{ op: { t: 'card.set', id: id('nobody'), title: 'X' }, quiet: false }] }])).toBeNull();
  });

  it('keeps a change if the server has no room', () => {
    const replica = replicaOf(copy, [{ n: 1, at: 5, batch: batch('mine', title('Mine')) }]);
    expect(receiveNothing(replica, { t: 'nothing', batch: id('mine'), why: 'full' }).replica.pending).toHaveLength(1);
    expect(receiveNothing(replica, { t: 'nothing', batch: id('mine') })).toMatchObject({ replica: { pending: [] }, settled: [{ pending: { n: 1 } }] });
  });

  it('refuses a whole board that is damaged, or is another one', () => {
    const whole = { t: 'whole', generation: 'g', rights: 'edit', seq: 5, parts: 1, arrived: [], undo: [], redo: [] } as const;
    const { cards: _, ...rest } = sample();
    const at = (content: object) => receiveWhole(emptyReplica(USER, BOARD), whole, [{ block: -1, text: JSON.stringify(content) }]);
    expect(at(rest)!.replica).toMatchObject({ generation: 'g', confirmed: { seq: 5 } });
    expect(at({ ...rest, id: 'x'.repeat(16) })).toBeNull();
    expect(at({ ...rest, name: 5 })).toBeNull();
    expect(receiveWhole(emptyReplica(USER, BOARD), whole, [{ block: -1, text: '{' }])).toBeNull();
  });
});

it('the status says what matters most', () => {
  const all = { trouble: null, connected: true, full: false, readOnly: false, pending: 0 };
  expect(statusOf(all, 0)).toEqual({ kind: 'synced' });
  expect(statusOf({ ...all, readOnly: true }, 0)).toEqual({ kind: 'read-only' });
  expect(statusOf({ ...all, pending: 2 }, 0)).toEqual({ kind: 'sending', pending: 2 });
  expect(statusOf({ ...all, pending: 2, full: true }, 0)).toEqual({ kind: 'full', pending: 2 });
  expect(statusOf({ ...all, connected: false }, 0)).toEqual({ kind: 'connecting' });
  expect(statusOf({ ...all, trouble: 'daily-limit' }, Date.UTC(2027, 0, 1, 15))).toEqual({ kind: 'daily-limit', pending: 0, until: Date.UTC(2027, 0, 2) });
});

describe('the connection', () => {
  const DELAYS = { retry: [100, 1_000], ping: 30_000, pong: 5_000 };
  let events: WireEvents[];
  let sent: string[];
  let closed: number;
  let fails: Unreachable | null;
  let link: Link;
  let seen: string[];
  beforeEach(() => {
    vi.useFakeTimers();
    [events, sent, closed, fails, seen] = [[], [], 0, null, []];
    const remote = {
      connect: async (each: WireEvents) => {
        if (fails) throw fails;
        events.push(each);
        return { send: (text: string) => { sent.push(text); }, close: () => { closed += 1; } };
      },
    } as unknown as Remote;
    const listener: LinkEvents = { onOpen: () => { seen.push('open'); }, onText: (text) => { seen.push(text); }, onTrouble: (trouble) => { seen.push(trouble); } };
    link = new Link(remote, listener, DELAYS);
  });
  afterEach(() => {
    link.close();
    vi.useRealTimers();
  });
  const pass = (time: number) => vi.advanceTimersByTimeAsync(time);

  it('opens again when it falls, a little later each time', async () => {
    await pass(0);
    events[0]!.onClose(1006);
    fails = new Unreachable('offline');
    await pass(100);
    expect(seen).toEqual(['open', 'server', 'offline']);
    await pass(400);
    expect(seen).toHaveLength(3);
    fails = null;
    await pass(600);
    expect(seen.at(-1)).toBe('open');
    expect(link.isOpen).toBe(true);
  });

  it('tries at once if there is a reason to', async () => {
    fails = new Unreachable('offline');
    await pass(100);
    fails = null;
    link.hurry();
    await pass(0);
    expect(seen.at(-1)).toBe('open');
    link.hurry();
    await pass(0);
    expect(events).toHaveLength(1);
  });

  it('believes the browser when it says that there is no network', async () => {
    await pass(0);
    fails = new Unreachable('offline');
    link.cut();
    expect(closed).toBe(1);
    link.cut();
    expect(seen).toEqual(['open', 'offline']);
    fails = null;
    link.hurry();
    await pass(0);
    expect(seen.at(-1)).toBe('open');
  });

  it.each([[4001, 'signed-out'], [4003, 'ended'], [4004, 'ended'], [4010, 'outdated']])('does not try again after %i', async (code, trouble) => {
    await pass(0);
    events[0]!.onClose(code);
    await pass(100_000);
    expect(seen).toEqual(['open', trouble]);
  });

  it('finds out that nobody is there any more', async () => {
    await pass(30_000);
    expect(sent).toEqual(['ping']);
    events[0]!.onText('pong');
    await pass(30_000);
    expect(sent).toEqual(['ping', 'ping']);
    expect(seen).toEqual(['open']);
    await pass(5_000);
    expect(closed).toBe(1);
    expect(seen).toEqual(['open', 'server']);
    events[0]!.onText('too late');
    await pass(100);
    expect(seen).toEqual(['open', 'server', 'open']);
  });
});

describe('the requests to the server', () => {
  const answering = (...answers: readonly (() => Response)[]) => {
    const calls: (readonly [string, RequestInit])[] = [];
    let n = 0;
    const remote = remoteBoard({
      origin: 'https://kanban.example', board: BOARD, user: 'u:AAAAAAAAAAAA',
      fetch: (async (url: string, init: RequestInit) => { calls.push([url, init]); return answers[Math.min(n++, answers.length - 1)]!(); }) as typeof fetch,
    });
    return { remote, calls };
  };
  const refusal = (status: number, code: string) => () => Response.json({ ok: false, error: { code } }, { status });
  const nothing: WireEvents = { onText: () => {}, onClose: () => {} };

  it.each([
    [refusal(401, 'signed-out'), 'signed-out'], [refusal(404, 'not-found'), 'ended'], [refusal(500, 'failed'), 'server'],
    [() => new Response('<html>1027</html>', { status: 429 }), 'daily-limit'], [() => { throw new TypeError('Failed to fetch'); }, 'offline'],
  ] as const)('say why they cannot go on: %#', async (answer, trouble) => {
    await expect(answering(answer).remote.connect(nothing)).rejects.toMatchObject({ trouble });
  });

  it('send a file, and say if it is not wanted', async () => {
    const { remote, calls } = answering(() => Response.json({ ok: true, data: null }));
    await remote.upload(SHA, new Blob(['x']));
    expect(calls[0]).toMatchObject([`https://kanban.example/api/boards/${BOARD}/files/${SHA}`, { method: 'PUT', credentials: 'same-origin' }]);
    await expect(answering(refusal(409, 'files-full')).remote.upload(SHA, new Blob())).rejects.toBeInstanceOf(FileRefused);
    await answering(refusal(403, 'not-allowed')).remote.upload(SHA, new Blob());
    await expect(answering(refusal(503, 'unavailable')).remote.upload(SHA, new Blob())).rejects.toBeInstanceOf(Unreachable);
  });

  it('do not follow a history that never ends', async () => {
    const page = (next: number | null) => () => Response.json({ ok: true, data: { rows: [], next } });
    expect(await answering(page(4)).remote.history(5, 10)).toEqual({ rows: [], next: 4 });
    await expect(answering(page(5)).remote.history(5, 10)).rejects.toMatchObject({ trouble: 'outdated' });
  });

  it('check what they download', async () => {
    const sha = '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881';
    expect(await (await answering(() => new Response('x')).remote.download(sha))!.text()).toBe('x');
    await expect(answering(() => new Response('y')).remote.download(sha)).rejects.toMatchObject({ trouble: 'server' });
    expect(await answering(refusal(404, 'not-found')).remote.download(sha)).toBeNull();
    await expect(answering(refusal(401, 'signed-out')).remote.download(sha)).rejects.toMatchObject({ trouble: 'signed-out' });
  });

  it('read the history, if it makes sense', async () => {
    const { remote, calls } = answering(() => Response.json({ ok: true, data: { rows: [], next: null } }), () => Response.json({ ok: true, data: 'x' }));
    expect(await remote.history(5, 10, id('card'))).toEqual({ rows: [], next: null });
    expect(calls[0]![0]).toContain(`/history?count=10&before=5&card=${id('card')}`);
    await expect(remote.history(null, 10)).rejects.toMatchObject({ trouble: 'outdated' });
  });
});

