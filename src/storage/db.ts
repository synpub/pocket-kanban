import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import { KanbanError } from '../errors';
import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';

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
}

export interface LoggedOp {
  readonly board: string;
  readonly seq: number;
  /** The ops saved together share it. */
  readonly batch: string;
  readonly author: string | null;
  readonly at: number;
  readonly op: Op;
}

export interface Schema extends DBSchema {
  boards: { key: string; value: BoardInfo };
  /** Kept apart from `boards` so that listing the boards stays light. */
  states: { key: string; value: SavedState };
  ops: { key: [string, number]; value: LoggedOp };
  /** By SHA-256, so the same file in more cards or boards is saved once. */
  blobs: { key: string; value: Blob };
}

/** Each one takes the database to the next version. Never change one already published: add another. */
export const MIGRATIONS: readonly ((database: IDBPDatabase<Schema>) => void)[] = [
  (database) => {
    database.createObjectStore('boards', { keyPath: 'id' });
    database.createObjectStore('states', { keyPath: 'id' });
    database.createObjectStore('ops', { keyPath: ['board', 'seq'] });
    database.createObjectStore('blobs');
  },
];

/** `onClosed` is called when the connection can no longer be used. */
export function openDatabase(name: string, onClosed: () => void, migrations = MIGRATIONS): Promise<IDBPDatabase<Schema>> {
  return openDB<Schema>(name, migrations.length, {
    upgrade(database, from) {
      for (const migrate of migrations.slice(from)) migrate(database);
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

export const ALL_STORES: StoreName[] = ['boards', 'states', 'ops', 'blobs'];
export type FullTx = WriteTx<StoreName>;

function storageError(error: unknown): KanbanError {
  if (error instanceof KanbanError) return error;
  const full = error instanceof DOMException && error.name === 'QuotaExceededError';
  return new KanbanError(full ? 'storage-full' : 'storage', { cause: error });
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
