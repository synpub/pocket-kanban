import * as v from 'valibot';
import { NICKNAME } from '../org/nicknames';
import { BACKGROUNDS, COLORS, ESTIMATE, HOURS, LIMITS, WHITEBOARD } from './limits';
import { isPosition } from './positions';

function isCalendarDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const day = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text);
}

// Half a surrogate pair would not survive the trip through UTF-8, and boards would differ.
const wellFormed = v.check<string, string>((s) => s.isWellFormed(), 'broken text');
const text = (max: number) => v.pipe(v.string(), v.maxLength(max), v.regex(/\S/), wellFormed);

const flag = v.boolean();
const upTo = (max: number) => v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(max));

const minutes = (min: number, max: number, block: number) => v.pipe(v.number(), v.integer(), v.minValue(min), v.maxValue(max), v.multipleOf(block));
const quarters = minutes(ESTIMATE.block, ESTIMATE.longest, ESTIMATE.block);
const time = minutes(0, HOURS.day, HOURS.block);
const forecast = v.pipe(
  v.strictObject({
    step: minutes(ESTIMATE.block, ESTIMATE.longestStep, ESTIMATE.block), max: quarters, estimate: quarters,
    days: v.pipe(v.array(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(7))), v.minLength(1), v.check((days) => days.every((day, n) => !n || day > days[n - 1]!), 'not in order')),
    from: time, to: time,
  }),
  v.check(({ step, max, estimate, from, to }) => step <= max && estimate <= max && from < to, 'they do not agree'),
);
/** A column is not of completed cards and of cards not planned together (F1-130). */
export const isOneKind = ({ done, unplanned }: { readonly done?: boolean; readonly unplanned?: boolean }): boolean => !(done && unplanned);

/** What each field may contain, wherever it comes from. */
export const FIELDS = {
  id: v.pipe(v.string(), v.regex(/^[A-Za-z0-9]{12}$/)),
  board: v.pipe(v.string(), v.regex(/^[A-Za-z0-9]{16}$/)),
  person: v.pipe(v.string(), v.regex(/^(?:u:)?[A-Za-z0-9]{12}$/)),
  nickname: v.pipe(v.string(), v.regex(NICKNAME)),
  name: text(LIMITS.name),
  title: text(LIMITS.title),
  desc: v.pipe(v.string(), v.maxLength(LIMITS.description), wellFormed),
  about: v.pipe(v.string(), v.maxLength(LIMITS.boardDescription), wellFormed),
  due: v.nullable(v.pipe(v.string(), v.check(isCalendarDay, 'not a day'))),
  estimate: v.nullable(quarters),
  forecast,
  pos: v.pipe(v.string(), v.check(isPosition, 'not a position')),
  color: v.picklist(COLORS),
  flag,
  itemText: text(LIMITS.checklistText),
  comment: text(LIMITS.comment),
  fileName: text(LIMITS.fileName),
  mime: v.pipe(v.string(), v.maxLength(LIMITS.mime), v.regex(/^[\w.+-]+\/[\w.+-]+$/)),
  fileSize: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(LIMITS.fileSize)),
  background: v.picklist(BACKGROUNDS),
  spot: v.strictObject({ x: upTo(WHITEBOARD.width - WHITEBOARD.note), y: upTo(WHITEBOARD.height - WHITEBOARD.note) }),
  sha: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
} as const;
const { id, person, name, title, desc, due, pos, color, itemText, comment } = FIELDS;
const mentions = v.pipe(v.array(person), v.maxLength(LIMITS.mentions));

const op = <T extends string, E extends v.ObjectEntries>(type: T, entries: E) =>
  v.strictObject({ t: v.literal(type), ...entries });
const may = v.exactOptional;

const OPS = [
  op('board.set', { name: may(name), color: may(v.nullable(color)), description: may(FIELDS.about), forecast: may(forecast) }),
  op('col.add', { id, name, pos, done: may(flag), unplanned: may(flag) }),
  op('col.set', { id, name: may(name), pos: may(pos), done: may(flag), unplanned: may(flag) }),
  op('col.archive', { id }),
  op('col.restore', { id }),
  op('col.purge', { id }),
  op('card.add', { id, col: id, pos, title, desc: may(desc), due: may(due), estimate: may(FIELDS.estimate) }),
  // `mentions` are those that the description did not have before: only to tell them.
  op('card.set', { id, title: may(title), desc: may(desc), due: may(due), estimate: may(FIELDS.estimate), color: may(v.nullable(color)), mentions: may(mentions) }),
  op('card.move', { id, col: id, pos }),
  op('card.archive', { id }),
  op('card.restore', { id }),
  op('card.purge', { id }),
  op('card.label', { id, label: id, on: flag }),
  op('card.assign', { id, person, on: flag, at: may(upTo(LIMITS.cardPeople - 1)) }),
  op('card.order', { id, person, at: upTo(LIMITS.cardPeople - 1) }),
  op('card.need', { id, other: id, on: flag }),
  op('card.place', { id, whiteboard: id, at: v.nullable(FIELDS.spot) }),
  op('label.add', { id, name, color }),
  op('label.set', { id, name: may(name), color: may(color) }),
  op('label.remove', { id }),
  op('person.add', { id: person, name, nickname: may(FIELDS.nickname) }),
  op('person.set', { id: person, name, nickname: may(FIELDS.nickname) }),
  op('person.merge', { from: person, to: person }),
  op('person.remove', { id: person }),
  op('person.erase', { id: person }),
  op('whiteboard.add', { id, name, background: FIELDS.background }),
  op('whiteboard.set', { id, name }),
  op('whiteboard.remove', { id }),
  op('list.add', { card: id, id, name, pos }),
  op('list.set', { card: id, id, name: may(name), pos: may(pos) }),
  op('list.remove', { card: id, id }),
  op('check.add', { card: id, list: id, id, text: itemText, pos }),
  op('check.set', { card: id, id, list: may(id), text: may(itemText), done: may(flag), pos: may(pos) }),
  op('check.remove', { card: id, id }),
  op('comment.add', { card: id, id, text: comment, mentions: may(mentions) }),
  op('comment.set', { card: id, id, text: comment, mentions: may(mentions) }),
  op('comment.remove', { card: id, id }),
  op('comment.restore', { card: id, id }),
  op('file.add', { card: id, id, name: FIELDS.fileName, mime: FIELDS.mime, size: FIELDS.fileSize, sha: FIELDS.sha }),
  op('file.remove', { card: id, id }),
] as const;

const OpSchema = v.pipe(v.variant('t', OPS), v.check((op) => (op.t !== 'col.add' && op.t !== 'col.set') || isOneKind(op), 'both kinds'));

export type Op = v.InferOutput<typeof OpSchema>;
export type OpType = Op['t'];
export type OpOf<T extends OpType> = Extract<Op, { t: T }>;

export const OP_TYPES: readonly OpType[] = OPS.map((schema) => schema.entries.t.literal);

/** Whether this is somebody with an account on a server, and not a name typed in by hand. */
export const isUser = (id: string): boolean => id.startsWith('u:');

/** Ops may come from files and from other people: null if this is not a well-formed one. */
export function parseOp(input: unknown): Op | null {
  const result = v.safeParse(OpSchema, input, { abortEarly: true });
  return result.success ? result.output : null;
}
