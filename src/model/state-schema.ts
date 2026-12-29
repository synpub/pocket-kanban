import * as v from 'valibot';
import { FIRST_RULES, LIMITS } from './limits';
import { hasCircle } from './needs';
import { FIELDS, isOneKind, isUser } from './schema';
import type { BoardState, Card } from './types';

const { id, person, name, pos, flag } = FIELDS;

/** Anything a Date can show. */
export const moment = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(8_640_000_000_000_000));
export const author = v.nullable(person);

const isUnique = (ids: readonly string[]): boolean => new Set(ids).size === ids.length;
const ids = <T extends v.GenericSchema<string>>(schema: T, max = Infinity) => v.pipe(v.array(schema), v.maxLength(max), v.check((list) => isUnique(list as readonly string[]), 'repeated'));
const items = <T extends v.GenericSchema<{ readonly id: string }>>(schema: T, max: number) =>
  v.pipe(v.array(schema), v.maxLength(max), v.check((list) => isUnique((list as readonly { id: string }[]).map((item) => item.id)), 'repeated'));
/** Each item is under its own ID. */
const byId = <K extends v.GenericSchema<string, string>, T extends v.GenericSchema<{ readonly id: string }>>(key: K, schema: T, max: number) =>
  v.pipe(v.record(key, schema), v.check((record) => {
    const entries = Object.entries(record as Readonly<Record<string, { id: string }>>);
    return entries.length <= max && entries.every(([at, item]) => item.id === at);
  }, 'wrong place'));

const comment = v.strictObject({ id, text: FIELDS.comment, mentions: ids(person, LIMITS.mentions), author, at: moment, editedAt: v.nullable(moment) });
const card = v.strictObject({
  id, col: id, pos, title: FIELDS.title, desc: FIELDS.desc, due: FIELDS.due,
  // As those below, it is not in the boards saved before it existed. It is here as the server writes it in the same order.
  estimate: v.optional(FIELDS.estimate, null),
  labels: ids(id, LIMITS.cardLabels),
  people: ids(person, LIMITS.cardPeople),
  checklists: items(v.strictObject({ id, name, pos }), LIMITS.checklists),
  checks: items(v.strictObject({ id, list: id, text: FIELDS.itemText, done: flag, pos }), LIMITS.checklists * LIMITS.checks),
  comments: items(comment, LIMITS.comments),
  deletedComments: items(comment, LIMITS.deletedComments),
  files: items(v.strictObject({ id, name: FIELDS.fileName, mime: FIELDS.mime, size: FIELDS.fileSize, sha: FIELDS.sha }), LIMITS.files),
  // The boards saved before these existed do not have them.
  needs: v.optional(ids(id, LIMITS.needs), []), places: v.optional(v.record(id, FIELDS.spot), {}), color: v.optional(v.nullable(FIELDS.color), null),
  archived: flag, createdAt: moment, createdBy: author,
});

const BoardSchema = v.strictObject({
  id: FIELDS.board,
  name,
  description: FIELDS.about,
  color: v.nullable(FIELDS.color),
  forecast: v.optional(FIELDS.forecast, () => ({ ...FIRST_RULES, days: [...FIRST_RULES.days] })),
  cols: byId(id, v.strictObject({ id, name, pos, done: flag, unplanned: v.optional(flag, false), archived: flag }), LIMITS.columns),
  cards: byId(id, card, LIMITS.cards),
  labels: byId(id, v.strictObject({ id, name, color: FIELDS.color }), LIMITS.labels),
  people: v.pipe(
    byId(person, v.strictObject({ id: person, name, nickname: v.exactOptional(FIELDS.nickname), erased: v.exactOptional(v.literal(true)) }), Infinity),
    v.check((people) => Object.keys(people).filter((one) => !isUser(one)).length <= LIMITS.people, 'too many'),
  ),
  whiteboards: v.optional(byId(id, v.strictObject({ id, name, background: FIELDS.background }), LIMITS.whiteboards), {}),
  purged: ids(id),
  merged: v.record(person, person),
});

/** Whether everything that a card speaks of is there. */
function holdsTogether(state: BoardState, { col, labels, people, checklists, checks, comments, deletedComments, needs, places }: Card): boolean {
  const lists = new Map(checklists.map((list) => [list.id, 0]));
  for (const { list } of checks) lists.set(list, (lists.get(list) ?? Infinity) + 1);
  const all = [...comments, ...deletedComments];
  return state.cols[col] !== undefined
    && labels.every((label) => state.labels[label])
    && [...people, ...all.flatMap(({ mentions }) => mentions)].every((other) => state.people[other])
    && needs.every((other) => state.cards[other])
    && Object.keys(places).every((whiteboard) => state.whiteboards[whiteboard])
    && [...lists.values()].every((count) => count <= LIMITS.checks)
    && isUnique(all.map((other) => other.id));
}

/** A whole board that may come from anywhere: null unless it is one that the changes of a user can lead to. */
export function parseState(input: unknown): BoardState | null {
  const result = v.safeParse(BoardSchema, input, { abortEarly: true });
  if (!result.success) return null;
  const state: BoardState = result.output;
  const together = Object.values(state.cards).every((one) => holdsTogether(state, one))
    && !hasCircle(state.cards)
    && Object.values(state.cols).every(isOneKind)
    && state.purged.every((gone) => !state.cards[gone] && !state.cols[gone])
    && Object.keys(state.merged).every((old) => !state.people[old]);
  return together ? state : null;
}
