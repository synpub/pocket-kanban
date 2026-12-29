import { join } from 'node:path';
import { createTestHarness } from 'wrangler';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { newId } from '../../src/model/ids';
import type { Op } from '../../src/model/schema';
import { PROTOCOL, readFromServer, type FromServer, type Whole } from '../../src/sync/protocol';
import { emptyReplica, receiveRows, receiveWhole, type Replica } from '../../src/sync/replica';
import type { Piece } from '../../src/sync/pieces';
import { Browser, OPERATOR, operator, PASSWORD, secretOf } from './helpers';

/** Criteria 1 and 4 of 6.11, in Cloudflare's local runtime: without the network, but with everything else. */
const harness = createTestHarness({
  root: join(import.meta.dirname, '..'),
  workers: [{ configPath: './wrangler.jsonc', secrets: { OPERATOR_KEY: OPERATOR } }],
});
let origin = '';
let admin: Browser;
let user: string;
let board: string;
const serve = async (request: Request): Promise<Response> => {
  const { url, method, headers } = request;
  return await harness.fetch(url, { method, headers: [...headers], ...(method === 'GET' ? {} : { body: await request.text() }) }) as unknown as Response;
};

beforeAll(async () => {
  origin = (await harness.listen()).url.origin;
  admin = new Browser({ serve }, undefined, origin);
  const { token } = (await admin.call('POST', '/api/operator/setup-token', undefined, operator)).data;
  user = (await admin.ok('POST', '/api/setup', { token, firstName: 'Anna', lastName: 'Rossi', nickname: 'anna', password: PASSWORD, org: { name: 'Acme', description: '' } })).id;
  board = (await admin.ok('POST', '/api/boards', { name: 'Big' })).id;
});
afterAll(async () => { await harness.close(); });

/** One person alone may not send so many changes in a row: see `Pace`. */
async function invite(n: number): Promise<Browser> {
  const { link } = await admin.ok('POST', '/api/invitations', { firstName: 'Person', lastName: `${n}`, role: 'admin' });
  const browser = new Browser({ serve }, undefined, origin);
  await browser.ok('POST', '/api/invitations/accept', { secret: secretOf(link), firstName: 'Person', lastName: `${n}`, nickname: `person-${n}`, password: PASSWORD });
  return browser;
}

/** Opens the board from nothing, and follows it. */
async function open(browser = admin): Promise<{ readonly socket: WebSocket; readonly replica: () => Replica; readonly until: (check: (replica: Replica) => boolean) => Promise<void> }> {
  const { ticket } = await browser.ok('POST', `/api/boards/${board}/ticket`);
  const socket = new WebSocket(`${origin.replace('http', 'ws')}/api/boards/${board}/connect?ticket=${ticket}`);
  let replica = emptyReplica(user, board);
  let whole: Whole | null = null;
  let pieces: Piece[] = [];
  let changed: () => void = () => {};
  const receive = (message: FromServer): void => {
    if (message.t === 'whole') [whole, pieces] = [message, []];
    if (message.t === 'part') pieces.push(message);
    if (whole && message.t === 'part' && pieces.length === whole.parts) replica = receiveWhole(replica, whole, pieces)!.replica;
    if (message.t === 'news') replica = receiveRows(replica, message.rows)!.replica;
    changed();
  };
  socket.onmessage = ({ data }) => receive(readFromServer(String(data))!);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.send(JSON.stringify({ t: 'hello', v: PROTOCOL, generation: null, after: 0, pending: [] }));
  const until = async (check: (replica: Replica) => boolean): Promise<void> => {
    while (!check(replica)) await new Promise<void>((resolve) => { changed = resolve; });
  };
  await until(({ generation }) => generation !== null);
  return { socket, replica: () => replica, until };
}

const PEOPLE = 12;
const send = (socket: WebSocket, batches: readonly (readonly Op[])[]): void =>
  socket.send(JSON.stringify({ t: 'send', batches: batches.map((ops) => ({ id: newId(), kind: 'do', ops })) }));

it('a board with 1,000 cards and 10,000 changes opens in less than 3 seconds, and a change arrives in less than 1', async () => {
  const one = await open();
  const people: Awaited<ReturnType<typeof open>>[] = [];
  for (let n = 0; n < PEOPLE; n += 1) people.push(await open(await invite(n)));
  const cols = Array.from({ length: 5 }, () => newId());
  const cards = Array.from({ length: 1_000 }, () => newId());
  const changes: (readonly Op[])[] = [
    ...cols.map((id, n): readonly Op[] => [{ t: 'col.add', id, name: `Column ${n}`, pos: `a${n}` }]),
    ...cards.map((id, n): readonly Op[] => [{ t: 'card.add', id, col: cols[n % 5]!, title: `Card ${n}`, pos: `a${String(n).padStart(4, '0')}V`, desc: 'What there is to do. '.repeat(25) }]),
    ...Array.from({ length: 9_000 }, (_, n): readonly Op[] => [{ t: 'comment.add', card: cards[n % 1_000]!, id: newId(), text: `Comment ${n}, long enough to look real.` }]),
  ];
  for (let from = 0; from < changes.length; from += 100) {
    send(people[(from / 100) % PEOPLE]!.socket, changes.slice(from, from + 100));
    await one.until(({ confirmed }) => confirmed.seq >= from + Math.min(100, changes.length - from));
  }

  people.forEach(({ socket }) => socket.close());

  const start = performance.now();
  const two = await open();
  const opening = performance.now() - start;
  expect(Object.keys(two.replica().confirmed.state.cards)).toHaveLength(1_000);
  expect(two.replica().confirmed.state).toEqual(one.replica().confirmed.state);

  const delays: number[] = [];
  for (let n = 0; n < 100; n += 1) {
    const title = `Changed ${n}`;
    const sent = performance.now();
    send(one.socket, [[{ t: 'card.set', id: cards[n]!, title }]]);
    await two.until(({ confirmed }) => confirmed.state.cards[cards[n]!]!.title === title);
    delays.push(performance.now() - sent);
  }
  const usual = delays.toSorted((a, b) => a - b)[94]!;
  console.info(`Opened in ${Math.round(opening)} ms. 95% of the changes arrived in ${usual.toFixed(1)} ms.`);
  expect(opening).toBeLessThan(3_000);
  expect(usual).toBeLessThan(1_000);
  one.socket.close();
  two.socket.close();
}, 90_000);
