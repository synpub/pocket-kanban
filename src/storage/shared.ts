import type { IDBPTransaction } from 'idb';
import { KanbanError } from '../errors';
import type { Lost, Pending, Place, SharedCopy } from '../sync/copies';
import { sweepBlobs, type PreparedFile } from './blobs';
import { ALL_STORES, db, write, type FullTx, type Schema } from './db';

const keyOf = ({ server, user, board }: Place): [string, string, string] => [server, user, board];
const pendingOf = ({ n, batch, at }: Pending): Pending => ({ n, batch, at });

/** Another page of the extension may have just disconnected the server: nothing of it may come back. */
const isKnown = async (tx: Pick<IDBPTransaction<Schema, ['servers'], 'readwrite'>, 'objectStore'>, { server }: Place): Promise<boolean> =>
  server === '' || await tx.objectStore('servers').getKey(server) !== undefined;

export interface SavedBoard {
  readonly copy: SharedCopy | null;
  readonly pending: readonly Pending[];
}

export async function loadShared(place: Place): Promise<SavedBoard> {
  const tx = (await db()).transaction(['shared', 'outbox']);
  const [copy, queued] = await Promise.all([tx.objectStore('shared').get(keyOf(place)), tx.objectStore('outbox').index('board').getAll(keyOf(place))]);
  return { copy: copy ?? null, pending: queued.map(pendingOf) };
}

export async function loadPending(place: Place): Promise<readonly Pending[]> {
  return (await (await db()).getAllFromIndex('outbox', 'board', keyOf(place))).map(pendingOf);
}

/** From here on a change survives a restart, with the content of its files (F2-253). */
export function queue(place: Place, change: Omit<Pending, 'n'>, files: readonly PreparedFile[] = []): Promise<Pending> {
  return write(['outbox', 'blobs', 'servers'], async (tx) => {
    if (!await isKnown(tx, place)) throw new KanbanError('not-found');
    const { server, user, board } = place;
    await Promise.all(files.map(({ sha, blob }) => tx.objectStore('blobs').put(blob, sha)));
    // The number is given by the database, also when more tabs write at the same time.
    const n = await tx.objectStore('outbox').add({ server, user, board, ...change } as never);
    return { ...change, n };
  });
}

/**
 * Saves what the server has confirmed together with what is no longer pending: a change is always in one place or in
 * the other, whatever happens in the middle.
 */
export async function saveShared(copy: SharedCopy, answered: readonly number[], lost: readonly Lost[]): Promise<void> {
  const save = async (tx: Pick<FullTx, 'objectStore'>): Promise<void> => {
    await Promise.all([...answered.map((n) => tx.objectStore('outbox').delete(n)), ...lost.map((one) => tx.objectStore('lost').put(one))]);
  };
  await write(['shared', 'servers', ...ALL_STORES], async (tx) => {
    if (!await isKnown(tx as never, copy)) return;
    const known = await tx.objectStore('shared').get(keyOf(copy));
    // Another tab may have saved something newer.
    if (!known || known.generation !== copy.generation || known.seq <= copy.seq) await tx.objectStore('shared').put(copy);
    await save(tx as unknown as FullTx);
    if (answered.length) await sweepBlobs(tx as unknown as FullTx);
  });
}

/** The board is no longer accessible: its copy goes away, and what was never sent waits for the person to see it (F2-263). */
export async function endShared(place: Place, name: string): Promise<readonly Lost[]> {
  return write(['shared', ...ALL_STORES], async (tx) => {
    const queued = await tx.objectStore('outbox').index('board').getAll(keyOf(place));
    const lost = queued.map((one): Lost => ({ ...one, name, why: 'ended' }));
    await Promise.all([
      tx.objectStore('shared').delete(keyOf(place)),
      ...queued.map(({ n }) => tx.objectStore('outbox').delete(n)),
      ...lost.map((one) => tx.objectStore('lost').put(one)),
    ]);
    return lost;
  });
}

export const readLost = async (place: Place): Promise<readonly Lost[]> => (await db()).getAllFromIndex('lost', 'board', keyOf(place));

/** The person has seen them, and has copied what they needed. */
export async function dismissLost(ns: readonly number[]): Promise<void> {
  await write(ALL_STORES, async (tx) => {
    await Promise.all(ns.map((n) => tx.objectStore('lost').delete(n)));
    await sweepBlobs(tx);
  });
}

/** Of every person, whoever the server has said that they are. */
const ofServer = (server: string): IDBKeyRange => IDBKeyRange.bound([server, '', ''], [server, '\uffff', '\uffff']);
const allOf = (server: string, user: string): IDBKeyRange => IDBKeyRange.bound([server, user, ''], [server, user, '\uffff']);

/** How many changes would be lost by deleting everything of a person. */
export async function countUnsent(server: string, user: string): Promise<number> {
  return (await db()).countFromIndex('outbox', 'board', allOf(server, user));
}

/** The boards of a person that have something here, and whether some of it has not been sent. */
export async function boardsHere(server: string, user: string): Promise<readonly { readonly board: string; readonly pending: boolean }[]> {
  const tx = (await db()).transaction(['shared', 'outbox']);
  const [copies, queued] = await Promise.all([tx.objectStore('shared').getAllKeys(allOf(server, user)), tx.objectStore('outbox').index('board').getAll(allOf(server, user))]);
  const pending = new Set(queued.map(({ board }) => board));
  return [...new Set([...pending, ...copies.map(([, , board]) => board)])].map((board) => ({ board, pending: pending.has(board) }));
}

/** All that was refused to a person, or never sent, on any board. */
export async function lostBy(server: string, user: string): Promise<readonly Lost[]> {
  return (await db()).getAllFromIndex('lost', 'board', allOf(server, user));
}
export const countLost = async (server: string, user: string): Promise<number> => (await db()).countFromIndex('lost', 'board', allOf(server, user));

/** Who has something here from a server: after signing out nobody should, but a session may also end from elsewhere. */
export async function whoIsHere(server: string): Promise<readonly string[]> {
  const tx = (await db()).transaction(['shared', 'outbox', 'lost']);
  const keys = await Promise.all([
    tx.objectStore('shared').getAllKeys(),
    tx.objectStore('outbox').getAll().then((all) => all.map(keyOf)),
    tx.objectStore('lost').getAll().then((all) => all.map(keyOf)),
  ]);
  return [...new Set(keys.flat().filter(([from]) => from === server).map(([, user]) => user))];
}

/** Signing out: nothing of that person stays here (F2-238). */
export const forgetPerson = (server: string, user: string): Promise<void> => forgetAll(allOf(server, user));
export const forgetPeople = (server: string): Promise<void> => forgetAll(ofServer(server));

async function forgetAll(range: IDBKeyRange): Promise<void> {
  await write(['shared', ...ALL_STORES], async (tx) => {
    await tx.objectStore('shared').delete(range);
    for (const name of ['outbox', 'lost'] as const) {
      const store = tx.objectStore(name);
      const keys = await store.index('board').getAllKeys(range);
      await Promise.all(keys.map((n) => store.delete(n)));
    }
    await sweepBlobs(tx as unknown as FullTx);
  });
}
