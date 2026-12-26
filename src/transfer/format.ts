import * as v from 'valibot';
import { KanbanError } from '../errors';
import { shaOf, type LoggedOp } from '../history/entry';
import { FIELDS, isUser, parseOp, type Op } from '../model/schema';
import { author, moment, parseState } from '../model/state-schema';
import type { BoardState } from '../model/types';
import type { SavedState } from '../storage/db';
import { opsReadyToShare, readyToShare } from '../storage/upgrade';

/** To raise whenever a board, or its history, is saved in a different way. Older files must still be read. */
export const FORMAT = 2;
export const BOARD_FILE = 'board.json';
export const fileFor = (sha: string): string => `files/${sha}`;

/** Without what can be worked out again, or that is only true for the board it comes from. */
type SharedEntry = Omit<LoggedOp, 'board' | 'cards' | 'sha'> & { readonly cards: readonly string[] };

export interface BoardFile {
  readonly createdAt: number;
  readonly saved: SavedState;
  readonly log: readonly LoggedOp[];
}

const name = v.exactOptional(v.pipe(v.string(), v.maxLength(200)));
/** Far more than anybody will ever do, and it can still grow. */
const seq = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2 ** 48));
const step = v.nullable(v.pipe(seq, v.minValue(1)));
const EntrySchema = v.strictObject({
  seq,
  batch: FIELDS.id,
  author,
  at: moment,
  op: v.nullable(v.unknown()),
  undo: v.array(v.unknown()),
  names: v.strictObject({ card: name, col: name, from: name, label: name, person: name, list: name, item: name, file: name }),
  kind: v.picklist(['do', 'undo', 'redo']),
  prev: step,
  quiet: FIELDS.flag,
  cards: v.array(FIELDS.id),
});
const FileSchema = v.strictObject({
  app: v.literal('pocket-kanban'), format: v.picklist([1, FORMAT]), exportedAt: moment, createdAt: moment,
  seq, undo: step, redo: step, state: v.unknown(), log: v.array(v.unknown()),
});

export function writeBoardFile({ createdAt, saved, log }: BoardFile, exportedAt: number): string {
  const { seq, undo, redo, state } = saved;
  const entries = log.map(({ board: _, sha: __, ...entry }): SharedEntry => ({ ...entry, cards: entry.cards.map(([, card]) => card) }));
  return JSON.stringify({ app: 'pocket-kanban', format: FORMAT, exportedAt, createdAt, seq, undo, redo, state, log: entries });
}

/** These cannot be undone, and undoing never does them. */
const FINAL: ReadonlySet<Op['t']> = new Set(['card.purge', 'col.purge', 'person.merge', 'person.erase']);

function validOp(input: unknown): Op {
  const op = parseOp(input);
  if (!op) throw new KanbanError('damaged-file');
  return op;
}

function readEntry(input: unknown, board: string, before: number, last: number): LoggedOp {
  const result = v.safeParse(EntrySchema, input, { abortEarly: true });
  if (!result.success) throw new KanbanError('damaged-file', { cause: result.issues });
  const { op: rawOp, undo: rawUndo, cards, ...entry } = result.output;
  // Going from an action to the one before must come to an end.
  if (entry.seq <= before || entry.seq > last || (entry.prev !== null && entry.prev >= entry.seq)) throw new KanbanError('damaged-file');
  const op = rawOp === null ? null : validOp(rawOp);
  const undo = rawUndo.map(validOp);
  if (undo.some(({ t }) => FINAL.has(t))) throw new KanbanError('damaged-file');
  return { ...entry, names: entry.names as LoggedOp['names'], board, op, undo, cards: cards.map((card) => [board, card, entry.seq] as const), ...(op ? shaOf(op, undo) : {}) };
}

function parseJson(text: string): Readonly<Record<string, unknown>> {
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data === 'object' && data !== null) return data as Readonly<Record<string, unknown>>;
  } catch {
    // Said below.
  }
  throw new KanbanError('damaged-file');
}

/** Whatever is in there: it is checked afterwards. */
function upgraded<T>(upgrade: (old: T) => T, old: unknown): unknown {
  try {
    return upgrade(old as T);
  } catch (cause) {
    throw new KanbanError('damaged-file', { cause });
  }
}

/** The board gets a new ID: a file never changes a board that is already there. */
export function readBoardFile(text: string, board: string): BoardFile {
  const data = parseJson(text);
  if (data.app !== 'pocket-kanban') throw new KanbanError('not-a-board');
  if (typeof data.format === 'number' && data.format > FORMAT) throw new KanbanError('newer-file');
  const result = v.safeParse(FileSchema, data, { abortEarly: true });
  const first = result.success && result.output.format === 1;
  const parsed = result.success ? parseState(first ? upgraded(readyToShare, result.output.state) : result.output.state) : null;
  // Nobody has an account on a local board.
  if (!result.success || !parsed || Object.keys(parsed.people).some(isUser)) throw new KanbanError('damaged-file');
  const { createdAt, seq: last, undo, redo } = result.output;
  if (Math.max(undo ?? 0, redo ?? 0) > last) throw new KanbanError('damaged-file');
  const state: BoardState = { ...parsed, id: board };
  let before = 0;
  const log = result.output.log.map((input) => {
    const entry = readEntry(first ? upgraded(opsReadyToShare<LoggedOp>, input) : input, board, before, last);
    before = entry.seq;
    return entry;
  });
  return { createdAt, saved: { id: board, seq: last, state, undo, redo }, log };
}
