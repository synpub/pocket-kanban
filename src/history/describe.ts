import { dayOf, formatDue } from '../board/dates';
import { duration } from '../board/estimates';
import { t } from '../i18n';
import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';
import type { LoggedOp } from './entry';
import { ERASED } from '../reducer/people';
import { namesOf, type Names } from './names';

export interface Line {
  readonly text: string;
  /** The text before and after the change, when it is too long to be told in a line. */
  readonly versions?: { readonly before: string; readonly after: string };
}

const LONGEST = 80;
const short = (name: string): string => (name.length > LONGEST ? `${name.slice(0, LONGEST - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : name);

const nameNow = (person: string): string => (person === ERASED ? t.org.formerMember : person);

interface Told {
  readonly op: Op;
  /** Those too long are cut. */
  readonly names: Names;
  /** The same fields as in the op, with the values from before. Only what has changed. */
  readonly old: Readonly<Record<string, unknown>>;
  /** In the history of the card itself, which needs no name. */
  readonly here: boolean;
}

/** `text`, followed by the card it was done to, unless it is obvious. */
const inCard = ({ names, here }: Told, text: string): string => (here ? text : t.didInside.inCard(text, names.card));

const versions = (before: unknown, after: string): Pick<Line, 'versions'> => (typeof before === 'string' ? { versions: { before, after } } : {});

/** By position, first comes the lowest. Null if it is not known. */
const goesUp = (old: unknown, pos: string): boolean | null => (typeof old !== 'string' ? null : old > pos);

function describeCard(told: Told): Line | null {
  const { op, names: { card, col, from, label, person, other, whiteboard }, old, here } = told;
  switch (op.t) {
    case 'card.add': return { text: here ? t.didHere.cardAdd(col) : t.did.cardAdd(card, col) };
    case 'card.move': {
      if (old.col === op.col) {
        const up = goesUp(old.pos, op.pos);
        return { text: here ? t.didHere.cardMoveIn(up, col) : t.did.cardMoveIn(up, card, col) };
      }
      const start = old.col === undefined ? undefined : from;
      return { text: here ? t.didHere.cardMoveTo(col, start) : t.did.cardMoveTo(card, col, start) };
    }
    case 'card.archive': return { text: here ? t.didHere.cardArchive : t.did.cardArchive(card) };
    case 'card.restore': return { text: here ? t.didHere.cardRestore : t.did.cardRestore(card) };
    case 'card.purge': return { text: t.did.cardPurge };
    case 'card.label': return { text: here ? t.didHere.cardLabel(op.on, label) : t.did.cardLabel(op.on, label, card) };
    case 'card.order': return { text: here ? t.didHere.cardOrder(op.at + 1, person) : t.did.cardOrder(op.at + 1, person, card) };
    case 'card.assign': return { text: here ? t.didHere.cardAssign(op.on, person) : t.did.cardAssign(op.on, person, card) };
    case 'card.need': return { text: here ? t.didHere.cardNeed(op.on, other) : t.did.cardNeed(op.on, card, other) };
    case 'card.place': {
      const how = op.at === null ? 'took' : old.at === null ? 'put' : 'moved';
      return { text: here ? t.didHere.cardPlace(how, whiteboard) : t.did.cardPlace(how, card, whiteboard) };
    }
    case 'card.set': return describeFields(told, op);
    default: return null;
  }
}

function describeFields({ names: { card }, old, here }: Told, op: Extract<Op, { t: 'card.set' }>): Line {
  if (op.title !== undefined) return { text: t.did.cardRename(short(op.title), card) };
  if (op.desc !== undefined) {
    const how = old.desc === '' ? 'wrote' : op.desc === '' ? 'removed' : 'changed';
    return { text: here ? t.didHere.cardDesc[how] : t.did.cardDesc(how, card), ...versions(old.desc, op.desc) };
  }
  if (op.color !== undefined) {
    const color = op.color && t.colors[op.color];
    return { text: here ? t.didHere.cardColor(color) : t.did.cardColor(color, card) };
  }
  if (op.estimate !== undefined) {
    const time = op.estimate && duration(op.estimate);
    return { text: here ? t.didHere.cardEstimate(time || null) : t.did.cardEstimate(time || null, card) };
  }
  const day = op.due ? formatDue(op.due, dayOf(new Date())) : null;
  return { text: here ? t.didHere.cardDue(day) : t.did.cardDue(day, card) };
}

function describeInside(told: Told): Line | null {
  const { op, names: { list, item, file }, old } = told;
  const { didInside: did } = t;
  switch (op.t) {
    case 'list.add': return { text: inCard(told, did.listAdd(short(op.name))) };
    case 'list.set': return { text: inCard(told, op.name === undefined ? did.listMove(list) : did.listRename(short(op.name), list)) };
    case 'list.remove': return { text: inCard(told, did.listRemove(list)) };
    case 'check.add': return { text: inCard(told, did.checkAdd(short(op.text), list)) };
    case 'check.remove': return { text: inCard(told, did.checkRemove(item, list)) };
    case 'check.set': {
      if (op.text !== undefined) return { text: inCard(told, did.checkRename(short(op.text), item)) };
      if (op.done !== undefined) return { text: inCard(told, did.checkTick(op.done, item)) };
      return { text: inCard(told, op.list === undefined ? did.checkMoveIn(goesUp(old.pos, op.pos ?? ''), item, list) : did.checkMoveTo(item, list)) };
    }
    case 'comment.add': return { text: inCard(told, did.commentAdd) };
    case 'comment.set': return { text: inCard(told, did.commentSet), ...versions(old.text, op.text) };
    case 'comment.remove': return { text: inCard(told, did.commentRemove) };
    case 'comment.restore': return { text: inCard(told, did.commentRestore) };
    case 'file.add': return { text: inCard(told, did.fileAdd(short(op.name))) };
    case 'file.remove': return { text: inCard(told, did.fileRemove(file)) };
    default: return null;
  }
}

function describeBoard({ op, names: { col, label, person, whiteboard }, old }: Told): Line {
  const { did } = t;
  switch (op.t) {
    case 'board.set': {
      if (op.name === undefined && op.color !== undefined) return { text: op.color === null ? did.boardNoColor : did.boardColor };
      if (op.name === undefined && op.forecast !== undefined) return { text: did.boardForecast };
      if (op.name === undefined) return { text: did.boardDescription, ...versions(old.description, op.description ?? '') };
      return { text: old.name === undefined ? did.boardName(short(op.name)) : did.boardRename(short(String(old.name)), short(op.name)) };
    }
    case 'col.add': return { text: did.colAdd(short(op.name)) };
    case 'col.set': {
      if (op.name !== undefined) return { text: did.colRename(short(op.name), col) };
      if (op.unplanned !== undefined && !op.done) return { text: did.colUnplanned(op.unplanned, col) };
      return { text: op.done === undefined ? did.colMove(col) : did.colDone(op.done, col) };
    }
    case 'col.archive': return { text: did.colArchive(col) };
    case 'col.restore': return { text: did.colRestore(col) };
    case 'col.purge': return { text: did.colPurge };
    case 'label.add': return { text: did.labelAdd(short(op.name)) };
    case 'label.set': return { text: op.name === undefined || short(op.name) === label ? did.labelColor(label) : did.labelRename(short(op.name), label) };
    case 'label.remove': return { text: did.labelRemove(label) };
    case 'whiteboard.add': return { text: did.whiteboardAdd(short(op.name)) };
    case 'whiteboard.set': return { text: did.whiteboardRename(short(op.name), whiteboard) };
    case 'whiteboard.remove': return { text: did.whiteboardRemove(whiteboard) };
    case 'person.add': return { text: did.personAdd(nameNow(op.name)) };
    case 'person.set': return { text: short(op.name) === person ? did.personNickname(person) : did.personRename(nameNow(op.name), person) };
    case 'person.merge': return { text: did.personMerge(person) };
    case 'person.remove': return { text: did.personRemove(person) };
    case 'person.erase': return { text: did.personErase };
    default: return { text: did.other };
  }
}

/** What an op did, in words. `here` if it is told in the history of its card. */
export function describe(entry: LoggedOp, state: BoardState, here = false): Line {
  const { op } = entry;
  if (!op) return { text: t.did.purged };
  const old = entry.undo.find((back) => back.t === op.t) ?? {};
  // Older entries have no names: today's are better than none.
  const { person, ...names }: Names = { ...namesOf(state, state, op), ...entry.names };
  const shorter: Names = Object.fromEntries(Object.entries(names).map(([kind, name]) => [kind, short(name)]));
  const told: Told = { op, names: person === undefined ? shorter : { ...shorter, person: nameNow(person) }, old: old as Readonly<Record<string, unknown>>, here };
  return describeCard(told) ?? describeInside(told) ?? describeBoard(told);
}
