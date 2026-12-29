import * as v from 'valibot';
import type { LoggedOp } from '../history/entry';
import { FIELDS, parseOp, type Op, type OpType } from '../model/schema';
import { moment } from '../model/state-schema';
import type { Batch, RefusedOp, Refusal, Rights } from './ledger';
import type { LogRow, NewsRow } from './rows';

/**
 * Who the page is for. The session is in a cookie, and somebody else may have signed in from another tab: what one
 * person did must never arrive as done by another.
 */
export const PERSON_HEADER = 'x-pocket-kanban-person';

/** What travels on the connection of a board, as JSON. To raise when the other side could no longer understand it. */
export const PROTOCOL = 1;

/** In characters. A message with the changes of a client, and one of the parts in which a whole board is sent. */
export const MESSAGE = 2_000_000;
/** The most that a server can send for a whole board, much more than what fits in one: beyond it, a server only wants to fill the memory. */
export const WHOLE = 100_000_000;
/** How many batches a client may send, or ask about, at once. */
export const BATCHES = 100;
/**
 * How much work a message may ask for. Moving every card of a full board, to make room for one, has to fit. A step may
 * be as much as a big batch, and for each file the server has to ask elsewhere.
 */
export const WORK = 6_000;
const WEIGHTS: Partial<Record<OpType, number>> = { 'card.move': 1, 'col.set': 1, 'file.add': 100 };
const WEIGHT = { op: 5, step: 250 } as const;
export const weightOf = (batch: Batch): number =>
  (batch.kind === 'do' ? batch.ops.reduce((sum, op) => sum + ((op && WEIGHTS[op.t]) ?? WEIGHT.op), 1) : WEIGHT.step);

export interface Hello {
  readonly t: 'hello';
  /** The protocol that the client speaks. */
  readonly v: number;
  /** Null, with 0, if the client has no copy of the board. */
  readonly generation: string | null;
  readonly after: number;
  /** Sent, or about to be, and never answered: the client wants to know if they arrived. */
  readonly pending: readonly string[];
}
export interface Send { readonly t: 'send'; readonly batches: readonly Batch[] }
export type FromClient = Hello | Send;

/** The answer to `hello`: what is missing, or the whole board, whose parts follow. */
export interface Welcome { readonly t: 'welcome'; readonly generation: string; readonly rights: Rights; readonly rows: readonly NewsRow[] }
export interface Whole {
  readonly t: 'whole';
  readonly generation: string;
  readonly rights: Rights;
  readonly seq: number;
  readonly parts: number;
  /** Which of the pending ones are already in it. */
  readonly arrived: readonly Arrived[];
  /** What this person can undo and redo. */
  readonly undo: readonly LogRow[];
  readonly redo: readonly LogRow[];
}
export interface Arrived { readonly batch: string; readonly refused?: readonly RefusedOp[] }
/** A piece of the text of a block of cards, or of the rest of the board. Those of the same block come one after the other. */
export interface Part { readonly t: 'part'; readonly block: number; readonly text: string }
export interface News { readonly t: 'news'; readonly rows: readonly NewsRow[] }
/** The answer to a batch that did nothing. */
export interface Nothing { readonly t: 'nothing'; readonly batch: string; readonly why?: Refusal; readonly refused?: readonly RefusedOp[] }
export interface NewRights { readonly t: 'rights'; readonly rights: Rights }
export type FromServer = Welcome | Whole | Part | News | Nothing | NewRights;

/** Why the server closes a connection. After these, trying again would be useless; after any other, it is not. */
export const CLOSED = { signedOut: 4001, noAccess: 4003, deleted: 4004, outdated: 4010 } as const;

const { id, flag } = FIELDS;
const seq = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2 ** 48));
const ids = v.pipe(v.array(id), v.maxLength(BATCHES));
const kind = v.picklist(['do', 'undo', 'redo']);
const generation = v.pipe(v.string(), v.maxLength(100));
const rights = v.picklist(['admin', 'edit', 'read']);

const FromClientSchema = v.variant('t', [
  v.strictObject({ t: v.literal('hello'), v: v.literal(PROTOCOL), generation: v.nullable(generation), after: seq, pending: ids }),
  v.strictObject({
    t: v.literal('send'),
    batches: v.pipe(v.array(v.variant('kind', [
      v.strictObject({ id, kind: v.literal('do'), ops: v.pipe(v.array(v.unknown()), v.maxLength(WORK)) }),
      v.strictObject({ id, kind: v.picklist(['undo', 'redo']), target: id }),
    ])), v.maxLength(BATCHES)),
  }),
]);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Null for anything else than a message of this protocol. */
export function readFromClient(text: string): FromClient | null {
  const result = v.safeParse(FromClientSchema, parseJson(text), { abortEarly: true });
  if (!result.success) return null;
  const message = result.output;
  if (message.t === 'hello') return message;
  const batches = message.batches.map((batch) => (batch.kind === 'do' ? { ...batch, ops: batch.ops.map(parseOp) } : batch));
  return batches.reduce((sum, batch) => sum + weightOf(batch), 0) > WORK ? null : { t: 'send', batches };
}

const op = v.pipe(v.unknown(), v.rawTransform<unknown, Op>(({ dataset, addIssue, NEVER }) => {
  const parsed = parseOp(dataset.value);
  if (parsed) return parsed;
  addIssue({ message: 'not an op' });
  return NEVER;
}));
const why = v.pipe(v.string(), v.maxLength(40));
const refused = v.array(v.strictObject({ n: seq, why }));
const head = { first: seq, batch: id, author: v.nullable(FIELDS.person), at: moment, kind, target: v.exactOptional(id) };
const newsRow = v.strictObject({ ...head, ops: v.array(v.strictObject({ op, quiet: flag })), refused: v.exactOptional(refused) });
const name = v.exactOptional(v.pipe(v.string(), v.maxLength(200)));
const logRow = v.strictObject({
  ...head,
  refused: v.exactOptional(refused),
  entries: v.array(v.strictObject({
    op: v.nullable(op), undo: v.array(op), quiet: flag, cards: v.array(id), sha: v.exactOptional(FIELDS.sha),
    names: v.strictObject({ card: name, col: name, from: name, label: name, person: name, list: name, item: name, file: name, other: name, whiteboard: name }),
  })),
});

const FromServerSchema = v.variant('t', [
  v.strictObject({ t: v.literal('welcome'), generation, rights, rows: v.array(newsRow) }),
  v.strictObject({ t: v.literal('whole'), generation, rights, seq, parts: seq, arrived: v.array(v.strictObject({ batch: id, refused: v.exactOptional(refused) })), undo: v.array(logRow), redo: v.array(logRow) }),
  v.strictObject({ t: v.literal('part'), block: v.pipe(v.number(), v.integer()), text: v.string() }),
  v.strictObject({ t: v.literal('news'), rows: v.array(newsRow) }),
  v.strictObject({ t: v.literal('nothing'), batch: id, why: v.exactOptional(why), refused: v.exactOptional(refused) }),
  v.strictObject({ t: v.literal('rights'), rights }),
]);

/** What comes from a server is checked too (F2-291). The whole board is checked when all its parts are here. */
export function readFromServer(text: string): FromServer | null {
  if (text.length > WHOLE) return null;
  const result = v.safeParse(FromServerSchema, parseJson(text), { abortEarly: true });
  return result.success ? result.output as FromServer : null;
}

/** A batch of the log, for example from a backup. */
export function parseLogRow(input: unknown): LogRow | null {
  const result = v.safeParse(logRow, input, { abortEarly: true });
  return result.success && result.output.entries.length ? result.output as unknown as LogRow : null;
}

/** A page of the history of a board, or of one of its cards, from the last action. */
export interface HistoryPage {
  readonly rows: readonly LogRow[];
  /** `before` for the next page, that may exist also after an empty one. Null at the end. */
  readonly next: number | null;
}
const HistorySchema = v.strictObject({ rows: v.array(logRow), next: v.nullable(seq) });

export function readHistoryPage(input: unknown): HistoryPage | null {
  const result = v.safeParse(HistorySchema, input, { abortEarly: true });
  return result.success ? result.output as { rows: readonly LogRow[]; next: number | null } : null;
}

/** Whether there is something in it to tell. */
export const isWorthTelling = (entry: Pick<LoggedOp, 'op' | 'quiet'>): boolean => entry.op !== null && !entry.quiet;
