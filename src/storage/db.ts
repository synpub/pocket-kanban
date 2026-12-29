import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import { KanbanError } from '../errors';
import type { LoggedOp } from '../history/entry';
import { completeState } from '../model/state';
import type { BoardState } from '../model/types';
import type { ConnectedServer } from '../org/server-record';
import type { Lost, Queued, SharedCopy } from '../sync/copies';
import { keepDeletedComments, nameChecklist, opsReadyToShare, readyToShare, splitChecklist, withColor, withHistory } from './upgrade';

export interface BoardInfo {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly openedAt: number;
}

export interface SavedState {
  readonly id: string;
  /** Number of the last op applied. */
  readonly seq: number;
  readonly state: BoardState;
  /** The last op of the action to be undone next. Those before it follow from there. */
  readonly undo: number | null;
  /** The same, for what can be redone. */
  readonly redo: number | null;
}

export interface Schema extends DBSchema {
  boards: { key: string; value: BoardInfo };
  /** Kept apart from `boards` so that listing the boards stays light. */
  states: { key: string; value: SavedState };
  ops: { key: [string, number]; value: LoggedOp; indexes: { card: [string, string, number]; sha: string } };
  /** By SHA-256, so the same file in more cards or boards is saved once. */
  blobs: { key: string; value: Blob };
  /** What is known here of the shared boards. Each person has their own copy. */
  shared: { key: [string, string, string]; value: SharedCopy };
  /** What has been done on them, and has not been confirmed by their server. */
  outbox: { key: number; value: Queued; indexes: { board: [string, string, string] } };
  /** What their server has refused, or has never received, until the person says that it can go (F2-263). */
  lost: { key: number; value: Lost; indexes: { board: [string, string, string] } };
  /** Those that the extension is connected to (F2-242). The web app has none here. */
  servers: { key: string; value: ConnectedServer };
}

type Migration = (database: IDBPDatabase<Schema>, tx: IDBPTransaction<Schema, StoreNames<Schema>[], 'versionchange'>) => void | Promise<void>;

/** Gives the saved boards what those made before did not have. */
async function completeStates(tx: Parameters<Migration>[1]): Promise<void> {
  for (const name of ['states', 'shared'] as const) {
    for (let cursor = await tx.objectStore(name).openCursor(); cursor; cursor = await cursor.continue()) {
      const saved = cursor.value;
      await cursor.update({ ...saved, state: completeState(saved.state) } as typeof saved);
    }
  }
}

/** Each one takes the database to the next version. Never change one already published: add another. */
export const MIGRATIONS: readonly Migration[] = [
  (database) => {
    database.createObjectStore('boards', { keyPath: 'id' });
    database.createObjectStore('states', { keyPath: 'id' });
    database.createObjectStore('ops', { keyPath: ['board', 'seq'] });
    database.createObjectStore('blobs');
  },
  async (_, tx) => {
    const states = tx.objectStore('states');
    for (const saved of await states.getAll()) await states.put(splitChecklist(saved));
    for (let cursor = await tx.objectStore('ops').openCursor(); cursor; cursor = await cursor.continue()) {
      const logged = nameChecklist(cursor.value);
      if (logged !== cursor.value) await cursor.update(logged);
    }
  },
  async (_, tx) => {
    const states = tx.objectStore('states');
    const ops = tx.objectStore('ops');
    for (const saved of await states.getAll()) await states.put(keepDeletedComments(saved));
    for (let cursor = await ops.openCursor(); cursor; cursor = await cursor.continue()) await cursor.update(withHistory(cursor.value));
    ops.createIndex('card', 'cards', { multiEntry: true });
    ops.createIndex('sha', 'sha');
  },
  async (_, tx) => {
    const states = tx.objectStore('states');
    for (const saved of await states.getAll()) await states.put(withColor(saved));
  },
  async (database, tx) => {
    database.createObjectStore('shared', { keyPath: ['server', 'user', 'board'] });
    for (const name of ['outbox', 'lost'] as const) {
      database.createObjectStore(name, { keyPath: 'n', autoIncrement: true }).createIndex('board', ['server', 'user', 'board']);
    }
    const states = tx.objectStore('states');
    for (const saved of await states.getAll()) await states.put({ ...saved, state: readyToShare(saved.state) });
    for (let cursor = await tx.objectStore('ops').openCursor(); cursor; cursor = await cursor.continue()) await cursor.update(opsReadyToShare(cursor.value));
  },
  (database) => { database.createObjectStore('servers', { keyPath: 'id' }); },
  // Dependencies and whiteboards.
  (_, tx) => completeStates(tx),
  // The color of the cards.
  (_, tx) => completeStates(tx),
  // The estimates, and the rules of the forecast.
  (_, tx) => completeStates(tx),
];

/** `onClosed` is called when the connection can no longer be used. */
export function openDatabase(name: string, onClosed: () => void, migrations = MIGRATIONS): Promise<IDBPDatabase<Schema>> {
  return openDB<Schema>(name, migrations.length, {
    upgrade(database, from, _to, tx) {
      // If it stops, opening fails too.
      tx.done.catch(() => undefined);
      const run = async (): Promise<void> => {
        for (const migrate of migrations.slice(from)) await migrate(database, tx);
      };
      // All or nothing: half converted data would be worse than the old ones.
      run().catch((error: unknown) => {
        console.error(error);
        try {
          tx.abort();
        } catch {
          // Already aborted by the failure itself.
        }
      });
    },
    // A newer version in another tab waits for this connection to close.
    blocking(_current, _blocked, event) {
      (event.target as IDBDatabase).close();
      onClosed();
    },
    terminated: onClosed,
  });
}

let connection: Promise<IDBPDatabase<Schema>> | undefined;

export function db(): Promise<IDBPDatabase<Schema>> {
  connection ??= openDatabase('pocket-kanban', () => {
    connection = undefined;
  }).catch((error: unknown) => {
    connection = undefined;
    throw error;
  });
  return connection;
}

type StoreName = StoreNames<Schema>;
type WriteTx<S extends StoreName> = IDBPTransaction<Schema, S[], 'readwrite'>;

export const ALL_STORES: StoreName[] = ['boards', 'states', 'ops', 'blobs', 'outbox', 'lost'];
export type FullTx = WriteTx<StoreName>;

function storageError(error: unknown): KanbanError {
  if (error instanceof KanbanError) return error;
  const name = error instanceof DOMException ? error.name : '';
  const code = { QuotaExceededError: 'storage-full', VersionError: 'outdated' } as const;
  return new KanbanError(name === 'QuotaExceededError' || name === 'VersionError' ? code[name] : 'storage', { cause: error });
}

/**
 * Runs `work` in one transaction: either everything it writes is saved, or nothing is.
 * IndexedDB runs transactions on the same stores one after the other, in all tabs, so what is read
 * inside cannot change before it is written. `work` must wait only for the database.
 */
export async function write<S extends StoreName, T>(stores: S[], work: (tx: WriteTx<S>) => Promise<T>): Promise<T> {
  try {
    const tx = (await db()).transaction(stores, 'readwrite');
    // The same failure also reaches us through `work` or the last line.
    tx.done.catch(() => undefined);
    try {
      const result = await work(tx);
      await tx.done;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // Already aborted by the failure itself.
      }
      throw error;
    }
  } catch (error) {
    throw storageError(error);
  }
}
