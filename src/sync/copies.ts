import type { BoardState } from '../model/types';
import type { Batch, RefusedOp, Refusal, Rights } from './ledger';
import type { Stacks } from './stacks';

/** Which board, on which server, and who is using it. */
export interface Place {
  /** Empty in the web app, which knows only its own server. */
  readonly server: string;
  readonly user: string;
  readonly board: string;
}

/** A shared board as its server has confirmed it (F2-252). */
export interface SharedCopy extends Place {
  readonly generation: string;
  readonly rights: Rights;
  readonly seq: number;
  readonly state: BoardState;
  readonly stacks: Stacks;
}

/** Something done here, that waits for its server. */
export interface Pending {
  /** They leave in this order. */
  readonly n: number;
  readonly batch: Batch;
  readonly at: number;
}
export type Queued = Place & Pending;

/** `ended`: the board was no longer accessible. `files-full` and `too-large`: the file could not be sent. */
export type LostWhy = Refusal | 'ended' | 'files-full' | 'too-large';
export interface Lost extends Place, Pending {
  /** How the board was called. */
  readonly name: string;
  readonly why?: LostWhy;
  /** If only some of its ops were refused. */
  readonly refused?: readonly RefusedOp[];
}

/** The files that a batch adds. */
export const contentsOf = (batch: Batch): readonly string[] =>
  (batch.kind === 'do' ? batch.ops.flatMap((op) => (op?.t === 'file.add' ? [op.sha] : [])) : []);
