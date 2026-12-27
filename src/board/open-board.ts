import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';
import type { PreparedFile } from '../storage/blobs';
import type { History } from '../storage/history';
import type { StepResult } from '../storage/steps';

/** Tells one action from the others: the number of its last op, or its batch. */
export type Mark = number | string;

/** The board shown in this page, wherever it is: in this browser, or on a server. */
export interface OpenBoard {
  /** The person who is using it. Null on a local board, where there is only one. */
  readonly me: string | null;
  /** Null until there is something to show. */
  readonly state: BoardState | null;
  readonly can: { readonly undo: boolean; readonly redo: boolean };
  /** The person can look at it, and nothing else (F2-223). */
  readonly readOnly: boolean;
  open(id: string): Promise<void>;
  /** Tells whether the change was saved. If not, the user has already been told why. */
  change(make: (state: BoardState) => readonly Op[], files?: readonly PreparedFile[]): Promise<boolean>;
  /** The action just done, to undo it, or just undone, to redo it. */
  next(kind: 'undo' | 'redo'): Mark | null;
  /** With `only`, nothing else than that action. */
  step(kind: 'undo' | 'redo', only?: Mark, onDone?: () => void): Promise<StepResult | null>;
  /** In case something was missed. */
  refresh(): Promise<void>;
  /** The last actions, or only what they did to a card. */
  history(count: number, card?: string): Promise<History>;
  /** The content of a file. Null if it is gone. */
  file(sha: string): Promise<Blob | null>;
}
