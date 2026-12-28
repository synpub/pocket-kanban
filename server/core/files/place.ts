import type { Bytes } from '../streams';

/** Somewhere to keep contents, each under a name of its own that is used only once. */
export interface Place {
  /** Reads the content to the end. If it fails, something may be left: to be deleted. */
  put(name: string, sha: string, length: number, content: Bytes): Promise<void>;
  /** Null if it is not there. */
  get(name: string, length: number): Promise<Bytes | null>;
  /** It can be repeated. */
  delete(name: string): Promise<void>;
}

/** The database of the server itself. All the others are outside, and each has a name. */
export const HERE = '';
/** The storage that belongs to the same account as the server, on the platforms that have one. */
export const SAME_ACCOUNT = 'r2';

/** Where new files go, and all the places that may still have some. */
export interface Places {
  readonly current: string;
  readonly outside: ReadonlyMap<string, Place>;
}
export const ONLY_HERE: Places = { current: HERE, outside: new Map() };
