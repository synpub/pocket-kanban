import type { NoticeKind } from '../../../src/org/notices';
import type { Color } from '../../../src/model/types';
import type { HistoryPage } from '../../../src/sync/protocol';
import type { Rights } from '../../../src/sync/ledger';
import type { CopyProgress } from '../incoming/incoming';
import type { Db } from '../ports';

/** Somebody who has a board open. */
export interface Viewer {
  readonly user: string;
  readonly session: string;
}

/** With a connection: after this time it needs another ticket, and so a session that is still open. */
export interface Admitted extends Viewer { readonly until: number }

export interface Connection {
  readonly viewer: Admitted;
  readonly isOpen: boolean;
  send(text: string): void;
  close(code: number): void;
}

/** What the Org has a copy of, for the list of the boards. */
export interface BoardCopy {
  readonly name: string;
  readonly description: string;
  readonly color: Color | null;
  /** Of the last change to them. */
  readonly seq: number;
}

/** How much room a board takes. */
export interface BoardSpace {
  /** In the database. */
  readonly bytes: number;
  /** What there is on it now: all of it has to fit in memory. */
  readonly characters: number;
}

export interface BoardPerson {
  readonly id: string;
  readonly name: string;
  readonly nickname: string;
  readonly rights: Rights;
  /** What they want to be told about, if it is not the usual. */
  readonly wishes?: readonly NoticeKind[];
}

/** Something that happened to a card, to be told to these people (F2-280). */
export interface Notice {
  /** Of the first op of the change. */
  readonly seq: number;
  readonly at: number;
  readonly author: string;
  readonly kind: NoticeKind;
  readonly card: string;
  readonly title: string;
  /** How many other cards it happened to. */
  readonly more: number;
  readonly people: readonly string[];
}

/** What a board has to tell the Org: notices, and then cards deleted forever, of which nothing must be left. */
export interface NewsForOrg {
  readonly notices: readonly Notice[];
  readonly gone: readonly string[];
}

/** All that the Org knows about a board, each time that something changes. */
export interface BoardNews {
  /** It only goes up: something older never takes the place of something newer. */
  readonly version: number;
  /** For a new board. */
  readonly start: { readonly by: string; readonly name: string; readonly description: string; readonly color: Color | null };
  /** Who can see it. */
  readonly people: readonly BoardPerson[];
  /** Whose name must be nowhere. */
  readonly erased: readonly string[];
  /** The sessions that have ended. */
  readonly ended: readonly string[];
}

export interface HistoryQuery {
  readonly before: number;
  readonly count: number;
  readonly card?: string | undefined;
}

/** The boards, as the Org sees them. Each one is somewhere else, and may not answer: then these fail. */
export interface Boards {
  tell(board: string, news: BoardNews): Promise<void>;
  remove(board: string): Promise<void>;
  ticket(board: string, viewer: Viewer): Promise<string>;
  change(board: string, user: string, change: Partial<Omit<BoardCopy, 'seq'>>): Promise<BoardCopy>;
  history(board: string, query: HistoryQuery): Promise<HistoryPage>;

  /** Of a local board that `owner` is copying there (F2-245). */
  progress(board: string, owner: string): Promise<CopyProgress>;
  /** Which of these contents still have to be sent. */
  needs(board: string, owner: string, shas: readonly string[]): Promise<readonly string[]>;
  /** It is all there. */
  copied(board: string, owner: string): Promise<BoardCopy>;
}

/** The files, as the boards see them. These too may fail. */
export interface FilesOfBoards {
  /** From now on this board needs this content. Null if this person has not sent it: knowing its hash is not enough (F2-276). */
  use(sha: string, board: string, user: string): Promise<{ readonly size: number } | null>;
  /** The board no longer needs them. It can be repeated. */
  release(shas: readonly string[], board: string): Promise<void>;
}

export interface BoardServices {
  readonly db: Db;
  readonly now: () => number;
  readonly connections: () => readonly Connection[];
  readonly files: FilesOfBoards;
  /** Gives the Org its copy. */
  readonly copy: (board: string, copy: BoardCopy) => Promise<void>;
  /** Tells the Org how much room it takes. False if the whole server has no more. */
  readonly tellSpace: (board: string, space: BoardSpace) => Promise<boolean>;
  /** It can be repeated. */
  readonly tellOrg: (board: string, news: readonly NewsForOrg[]) => Promise<void>;
  /** Asks for `wake` to be called at that time, or before. */
  readonly wakeAt: (time: number) => void;
  /** Deletes everything. */
  readonly wipe: () => Promise<void>;
  /** How much it can take. */
  readonly space: BoardSpace;
}
