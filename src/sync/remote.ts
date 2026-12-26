import type { LostWhy } from './copies';
import type { HistoryPage } from './protocol';

/**
 * Why the server cannot be used. The first three do not get better by trying again.
 * `daily-limit`: the free plan of Cloudflare has a limit for each day, that ends at midnight UTC.
 */
export type Trouble = 'signed-out' | 'ended' | 'outdated' | 'offline' | 'server' | 'daily-limit';

export class Unreachable extends Error {
  constructor(readonly trouble: Trouble, readonly status = 0) {
    super(trouble);
    this.name = 'Unreachable';
  }
}

/** The server does not want this file, and never will. */
export class FileRefused extends Error {
  constructor(readonly why: LostWhy) {
    super(why);
    this.name = 'FileRefused';
  }
}

export interface Wire {
  send(text: string): void;
  close(): void;
}

export interface WireEvents {
  readonly onText: (text: string) => void;
  /** Also when it was never opened. It is the last event. */
  readonly onClose: (code: number) => void;
}

/** One board on its server. Everything here may throw `Unreachable`. */
export interface Remote {
  connect(events: WireEvents): Promise<Wire>;
  upload(sha: string, content: Blob): Promise<void>;
  /** Null if the board no longer has it. */
  download(sha: string): Promise<Blob | null>;
  history(before: number | null, count: number, card?: string): Promise<HistoryPage>;
}
