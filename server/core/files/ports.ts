/** Where the contents of the files are kept, one for each SHA-256. */
export interface FileStore {
  /** Refused unless the content is the one that its name says, and no longer than it was said to be. */
  put(sha: string, user: string, length: number, content: ReadableStream<Uint8Array>): Promise<void>;
  /** Null if that board does not need it. */
  get(sha: string, board: string): Promise<StoredFile | null>;
}

export interface StoredFile {
  readonly size: number;
  readonly content: ReadableStream<Uint8Array>;
}
