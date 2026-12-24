import { reuseEqual } from '../board/reuse';
import { KanbanError } from '../errors';
import type { Op } from '../model/schema';
import type { BoardState, OpContext } from '../model/types';
import { tryApply } from '../reducer';
import { invert } from './invert';
import { cardOf, namesOf, type Names } from './names';

/** Undoing adds ops like any other change. Only this tells them apart. */
export type StepKind = 'do' | 'undo' | 'redo';

export interface LoggedOp {
  readonly board: string;
  readonly seq: number;
  /** The ops saved together share it: they are one action of the user. */
  readonly batch: string;
  readonly author: string | null;
  readonly at: number;
  /** Null when what it was about has been deleted forever. */
  readonly op: Op | null;
  /** The ops that take it back. None if it cannot be. */
  readonly undo: readonly Op[];
  readonly names: Names;
  readonly kind: StepKind;
  /** The last op of the action to be undone, or redone, after this one. */
  readonly prev: number | null;
  /** Only a consequence of another op, such as making room for a card: not worth telling. */
  readonly quiet: boolean;
  /** Board, card and `seq`: the history of a card is found by these. */
  readonly cards: readonly (readonly [string, string, number])[];
  /** The content that it adds or removes. */
  readonly sha?: string;
}

/** An op of an action being undone or redone. */
export interface Planned {
  readonly op: Op;
  readonly quiet: boolean;
}

export interface ActionInfo {
  readonly board: string;
  /** Of the last op before these. */
  readonly seq: number;
  readonly batch: string;
  readonly kind: StepKind;
  readonly prev: number | null;
}

const familyOf = (op: Op): string => op.t.slice(0, op.t.indexOf('.'));
const ONLY_PLACE: ReadonlySet<string> = new Set(['t', 'id', 'card', 'pos']);

/** It only gives its place to something else, which comes later in the same action. */
function makesRoom(state: BoardState, op: Op, undo: readonly Op[], later: () => readonly Op[]): boolean {
  const back = undo[0];
  if (undo.length !== 1 || back!.t !== op.t || !('pos' in op)) return false;
  const stays = op.t === 'card.move' ? state.cards[op.id]!.col === op.col : Object.keys(back!).every((key) => ONLY_PLACE.has(key));
  return stays && later().some((other) => familyOf(other) === familyOf(op) && 'pos' in other);
}

function touchedCards(before: BoardState, after: BoardState, op: Op): readonly string[] {
  const card = cardOf(op);
  if (card !== null) return [card];
  if (!['label.remove', 'person.remove', 'person.merge'].includes(op.t)) return [];
  return Object.keys(after.cards).filter((id) => before.cards[id] !== after.cards[id]);
}

export function shaOf(op: Op, undo: readonly Op[]): { readonly sha?: string } {
  const added = [op, ...undo].find((other) => other.t === 'file.add');
  return added?.t === 'file.add' ? { sha: added.sha } : {};
}

/**
 * Applies the ops of one action, all or none, and writes down what each one did. Those that change
 * nothing are left out. `quiet` is known already for what is undone or redone.
 */
export function logOps(state: BoardState, ops: readonly (Op | Planned)[], info: ActionInfo, context: OpContext): { readonly entries: readonly LoggedOp[]; readonly state: BoardState } {
  const planned = ops.map((op) => ('op' in op ? op : { op, quiet: null }));
  let now = state;
  const entries: LoggedOp[] = [];
  for (const [n, { op, quiet: known }] of planned.entries()) {
    const before = now;
    const result = tryApply(before, op, context);
    if (!result.ok) throw new KanbanError(result.reason === 'limit' ? 'limit' : 'invalid-op', { cause: result.reason });
    const undo = invert(before, op);
    // Comparing the boards is slow. Some ops have no way back, but do change something.
    if (!undo.length && reuseEqual(before, result.state) === before) continue;
    now = result.state;
    const seq = info.seq + entries.length + 1;
    const quiet = known ?? makesRoom(before, op, undo, () => planned.slice(n + 1).map((other) => other.op));
    entries.push({
      board: info.board, seq, batch: info.batch, author: context.author, at: context.at, op, undo, names: namesOf(before, now, op),
      kind: info.kind, prev: info.prev, quiet, ...shaOf(op, undo),
      cards: quiet ? [] : touchedCards(before, now, op).map((card) => [info.board, card, seq] as const),
    });
  }
  return { entries, state: now };
}

/** Whether there is something left in the action that can be taken back. */
export const canUndo = (action: readonly LoggedOp[]): boolean => action.some(({ op, undo, quiet }) => op !== null && !quiet && undo.length > 0);

const TEXTS: Readonly<Record<string, readonly string[]>> = { 'card.set': ['title', 'desc'], 'check.set': ['text'], 'list.set': ['name'] };
const PAUSE = 5 * 60_000;

/** Which text an action changes, if that is all it does. */
export function textOf(action: readonly LoggedOp[]): string | null {
  const [entry] = action;
  const back = entry?.undo[0] as Readonly<Record<string, unknown>> | undefined;
  if (!entry?.op || !back || action.length !== 1 || entry.kind !== 'do') return null;
  const changed = Object.keys(back).filter((key) => !['t', 'id', 'card'].includes(key));
  const [field] = changed;
  return changed.length === 1 && TEXTS[entry.op.t]?.includes(field!) ? `${entry.op.t} ${String(back.card)} ${String(back.id)} ${field}` : null;
}

/**
 * A text saves itself while it is being written: those saves are one action. The last one takes
 * the place of the one before, in the history and for undo. Null if they are not one.
 */
export function joinTexts(before: readonly LoggedOp[], action: readonly LoggedOp[]): { readonly hidden: LoggedOp; readonly entry: LoggedOp } | null {
  const text = textOf(action);
  const [old] = before;
  const [entry] = action;
  if (!text || text !== textOf(before) || old!.author !== entry!.author || entry!.at - old!.at > PAUSE) return null;
  const back = Object.entries(old!.undo[0]!);
  // Back to how it was at the beginning: as if nothing had happened.
  const same = back.every(([key, value]) => (entry!.op as Readonly<Record<string, unknown>>)[key] === value);
  return {
    hidden: { ...old!, quiet: true, cards: [] },
    entry: { ...entry!, undo: same ? [] : old!.undo, names: old!.names, prev: old!.prev, ...(same ? { quiet: true, cards: [] } : {}) },
  };
}

const isAbout = (op: Op, ids: ReadonlySet<string>): boolean => ids.has(cardOf(op) ?? (op.t.startsWith('col.') && 'id' in op ? op.id : ''));
const goesTo = (op: Op | undefined, ids: ReadonlySet<string>): boolean => (op?.t === 'card.move' || op?.t === 'card.add') && ids.has(op.col);

/** What is left of an entry when some cards and columns are deleted forever. The same one if it says nothing about them. */
export function erase(entry: LoggedOp, purged: ReadonlySet<string>): LoggedOp {
  const { op, undo, sha: _, ...rest } = entry;
  if (!op || op.t === 'card.purge' || op.t === 'col.purge') return entry;
  if (isAbout(op, purged)) return { ...rest, op: null, undo: [], names: {}, cards: [] };
  const [to, from] = [goesTo(op, purged), goesTo(undo[0], purged)];
  // The card has left that column, or it would be gone too: there is no going back through it.
  const left = to || from ? [] : undo.filter((back) => !isAbout(back, purged));
  const cards = entry.cards.filter(([, card]) => !purged.has(card));
  if (!to && !from && left.length === undo.length && cards.length === entry.cards.length) return entry;
  const { col, from: old, ...names } = entry.names;
  return { ...entry, undo: left, cards, names: { ...names, ...(col !== undefined && !to ? { col } : {}), ...(old !== undefined && !from ? { from: old } : {}) } };
}
