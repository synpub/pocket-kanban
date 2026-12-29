import type { BACKGROUNDS, COLORS } from './limits';

export type Color = (typeof COLORS)[number];

export type Background = (typeof BACKGROUNDS)[number];

export interface Column {
  readonly id: string;
  readonly name: string;
  readonly pos: string;
  /** Cards here count as completed. */
  readonly done: boolean;
  /** Cards here are left out of the forecast. Never together with `done`. */
  readonly unplanned: boolean;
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
  /** Only of who has an account: with it they are mentioned. */
  readonly nickname?: string;
  /** Their name was erased. */
  readonly erased?: true;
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
  /** Null is the user of a local board, or the server on a shared one. */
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
}

export interface Whiteboard {
  readonly id: string;
  readonly name: string;
  readonly background: Background;
}

/** The top left corner of a note. */
export interface Spot {
  readonly x: number;
  readonly y: number;
}

export interface Card {
  readonly id: string;
  readonly col: string;
  readonly pos: string;
  readonly title: string;
  readonly desc: string;
  readonly due: string | null;
  /** How long it should take, in minutes of work. */
  readonly estimate: number | null;
  readonly labels: readonly string[];
  /** In order: the first is the most responsible. */
  readonly people: readonly string[];
  readonly checklists: readonly Checklist[];
  /** Of all its checklists. */
  readonly checks: readonly Check[];
  readonly comments: readonly Comment[];
  /** Kept so that they can come back with their author and time, which an op cannot tell. The last one deleted is the last. */
  readonly deletedComments: readonly Comment[];
  readonly files: readonly FileRef[];
  /** The cards that it depends on. Never in a circle. */
  readonly needs: readonly string[];
  /** By the ID of the whiteboard. Where it is not, it is in the dock. */
  readonly places: Readonly<Record<string, Spot>>;
  /** Null has no stripe on the board, and on a whiteboard looks like its first label. */
  readonly color: Color | null;
  readonly archived: boolean;
  readonly createdAt: number;
  readonly createdBy: string | null;
}

/** How a board estimates its cards, and when its people work (C-19). In minutes. */
export interface ForecastRules {
  /** The estimates offered are the multiples of `step`, up to `max`. Those already given stay as they are. */
  readonly step: number;
  readonly max: number;
  /** For the cards that have none. */
  readonly estimate: number;
  /** The working days, in order: from Monday, 1, to Sunday, 7. */
  readonly days: readonly number[];
  /** From midnight, wherever whoever looks is. */
  readonly from: number;
  readonly to: number;
}

/** Plain JSON, so that it can be saved, exported and sent as it is. */
export interface BoardState {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Null is the one in the settings of each user. */
  readonly color: Color | null;
  readonly forecast: ForecastRules;
  readonly cols: Readonly<Record<string, Column>>;
  readonly cards: Readonly<Record<string, Card>>;
  readonly labels: Readonly<Record<string, Label>>;
  readonly people: Readonly<Record<string, Person>>;
  readonly whiteboards: Readonly<Record<string, Whiteboard>>;
  /** Cards and columns deleted for good: their IDs cannot come back. */
  readonly purged: readonly string[];
  /** Local people merged into others, from the old ID to the current one. */
  readonly merged: Readonly<Record<string, string>>;
}

/** What an op cannot say about itself: it comes from whoever receives the op. */
export interface OpContext {
  readonly author: string | null;
  readonly at: number;
  /** On a shared board some rules are different, and whoever has no name is the server itself. */
  readonly shared?: boolean;
}
