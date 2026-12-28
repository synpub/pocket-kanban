import type { Boards } from './board/ports';
import type { Lines } from './lines';
import type { FileSettings } from './files/settings';
import type { Pace } from './pace';

/**
 * What the rules need from the platform they run on. Nothing in core/ and http/ may depend on Cloudflare directly (F2-205).
 */
export type SqlValue = string | number | null | Uint8Array;

export interface Db {
  all<T>(sql: string, ...params: readonly SqlValue[]): readonly T[];
  /** Everything or nothing: if the work throws, none of it stays. It cannot be nested. */
  transaction<T>(work: () => T): T;
  /** In bytes. */
  size(): number;
}

export interface Hasher {
  hash(password: string): Promise<string>;
  /** With no hash it takes the same time, and is always false: the time must not tell that a nickname does not exist. */
  verify(password: string, hash: string | null): Promise<boolean>;
}

export interface Services {
  readonly db: Db;
  readonly hasher: Hasher;
  readonly boards: Boards;
  /** Asks for `wake` to be called at that time, or before. */
  readonly wakeAt: (time: number) => void;
  readonly now: () => number;
  readonly pace: Pace;
  readonly files: Pick<FileSettings, 'place' | 'limit'>;
  readonly lines: Lines;
  /** Sends a request to a push service. The answer is only its status. */
  readonly push: (endpoint: string, headers: Readonly<Record<string, string>>) => Promise<number>;
  /** Null if the server has none: then nobody is the operator. */
  readonly operatorKey: string | null;
  readonly version: string;
}
