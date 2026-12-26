/**
 * What the rules need from the platform they run on. Nothing in core/ and http/ may depend on Cloudflare directly (F2-205).
 */
export type SqlValue = string | number | null;

export interface Db {
  all<T>(sql: string, ...params: readonly SqlValue[]): readonly T[];
  /** Everything or nothing: if the work throws, none of it stays. It cannot be nested. */
  transaction<T>(work: () => T): T;
}

export interface Hasher {
  hash(password: string): Promise<string>;
  /** With no hash it takes the same time, and is always false: the time must not tell that a nickname does not exist. */
  verify(password: string, hash: string | null): Promise<boolean>;
}

export interface Services {
  readonly db: Db;
  readonly hasher: Hasher;
  readonly now: () => number;
  /** Null if the server has none: then nobody is the operator. */
  readonly operatorKey: string | null;
  readonly version: string;
}
