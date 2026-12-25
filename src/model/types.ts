import type { COLORS } from './limits';

export type Color = (typeof COLORS)[number];

export interface Notify {
  readonly assigned: boolean;
  readonly mentioned: boolean;
  readonly completed: boolean;
  readonly created: boolean;
  readonly commented: boolean;
}

export interface Column {
  readonly id: string;
  readonly name: string;
  readonly pos: string;
  /** Cards here count as completed. */
  readonly done: boolean;
  readonly archived: boolean;
}

export interface Label {
  readonly id: string;
  readonly name: string;
  readonly color: Color;
}

export interface Person {
  readonly id: string;
  readonly name: string;
}

export interface Checklist {
  readonly id: string;
  readonly name: string;
  readonly pos: string;
}

/** An item of a checklist. */
export interface Check {
  readonly id: string;
  readonly list: string;
  readonly text: string;
  readonly done: boolean;
  readonly pos: string;
}

export interface Comment {
  readonly id: string;
  readonly text: string;
  readonly mentions: readonly string[];
  /** Null is the user of a local board. */
  readonly author: string | null;
  readonly at: number;
  readonly editedAt: number | null;
}

export interface FileRef {
  readonly id: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly sha: string;
  /** The Telegram message that carries the file; null on local boards. */
  readonly msg: number | null;
}

export interface Card {
  readonly id: string;
  readonly col: string;
  readonly pos: string;
  readonly title: string;
  readonly desc: string;
  readonly due: string | null;
  readonly labels: readonly string[];
  readonly people: readonly string[];
  readonly checklists: readonly Checklist[];
  /** Of all its checklists. */
  readonly checks: readonly Check[];
  readonly comments: readonly Comment[];
  /** Kept so that they can come back with their author and time, which an op cannot tell. The last one deleted is the last. */
  readonly deletedComments: readonly Comment[];
  readonly files: readonly FileRef[];
  readonly archived: boolean;
  readonly createdAt: number;
  readonly createdBy: string | null;
}

/** Plain JSON, so that it can be saved, exported and sent as it is. */
export interface BoardState {
  readonly id: string;
  readonly name: string;
  /** Null is the one in the settings of each user. */
  readonly color: Color | null;
  readonly notify: Notify;
  readonly cols: Readonly<Record<string, Column>>;
  readonly cards: Readonly<Record<string, Card>>;
  readonly labels: Readonly<Record<string, Label>>;
  readonly people: Readonly<Record<string, Person>>;
  /** Cards and columns deleted for good: their IDs cannot come back. */
  readonly purged: readonly string[];
  /** Local people merged into others, from the old ID to the current one. */
  readonly merged: Readonly<Record<string, string>>;
}

/** What an op cannot say about itself: it comes from whoever receives the op. */
export interface OpContext {
  readonly author: string | null;
  readonly at: number;
  readonly msg: number | null;
}
