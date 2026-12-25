import { dayOf, formatDue } from '../board/dates';
import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';
import type { LoggedOp } from './entry';
import { namesOf, type Names } from './names';

export interface Line {
  readonly text: string;
  /** The text before and after the change, when it is too long to be told in a line. */
  readonly versions?: { readonly before: string; readonly after: string };
}

const LONGEST = 80;
const quote = (name: string): string => `“${name.length > LONGEST ? `${name.slice(0, LONGEST - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : name}”`;
const or = (name: string | undefined, otherwise: string): string => (name === undefined ? otherwise : quote(name));

interface Told {
  readonly op: Op;
  readonly names: Names;
  /** The same fields as in the op, with the values from before. Only what has changed. */
  readonly old: Readonly<Record<string, unknown>>;
  /** In the history of the card itself, which needs no name. */
  readonly here: boolean;
}

/** `text`, followed by the card it was done to, unless it is obvious. */
const inCard = ({ names, here }: Told, text: string): string => (here ? text : `${text} in ${or(names.card, 'a card')}`);

const versions = (before: unknown, after: string): Pick<Line, 'versions'> => (typeof before === 'string' ? { versions: { before, after } } : {});

/** By position, first comes the lowest. */
const direction = (old: unknown, pos: string): string => (typeof old !== 'string' ? '' : old > pos ? ' up' : ' down');

function describeCard(told: Told): Line | null {
  const { op, names, old, here } = told;
  const card = or(names.card, 'a card');
  const col = or(names.col, 'a deleted column');
  switch (op.t) {
    case 'card.add': return { text: here ? `Created in ${col}` : `Added ${card} to ${col}` };
    case 'card.move': {
      if (old.col === op.col) return { text: `Moved${here ? '' : ` ${card}`}${direction(old.pos, op.pos)} in ${col}` };
      const from = names.from === undefined || old.col === undefined ? '' : ` from ${quote(names.from)}`;
      return { text: `Moved${here ? '' : ` ${card}`}${from} to ${col}` };
    }
    case 'card.archive': return { text: here ? 'Archived' : `Archived ${card}` };
    case 'card.restore': return { text: here ? 'Taken out of the archive' : `Took ${card} out of the archive` };
    case 'card.purge': return { text: 'Deleted a card forever' };
    case 'card.label': {
      const label = or(names.label, 'a deleted label');
      const [verb, link] = op.on ? ['Added', 'to'] : ['Took off', 'from'];
      return { text: here ? `${verb} the label ${label}` : `${verb} the label ${label} ${link} ${card}` };
    }
    case 'card.assign': {
      const person = names.person ?? 'somebody';
      if (op.on) return { text: here ? `Assigned to ${person}` : `Assigned ${card} to ${person}` };
      return { text: here ? `No longer assigned to ${person}` : `${card} is no longer assigned to ${person}` };
    }
    case 'card.set': return describeFields(told);
    default: return null;
  }
}

function describeFields(told: Told): Line {
  const { op, names, old, here } = told as Told & { op: Extract<Op, { t: 'card.set' }> };
  const of = here ? '' : ` of ${or(names.card, 'a card')}`;
  if (op.title !== undefined) return { text: `Renamed ${or(names.card, 'a card')} to ${quote(op.title)}` };
  if (op.desc !== undefined) {
    const verb = old.desc === '' ? 'Wrote' : op.desc === '' ? 'Removed' : 'Changed';
    return { text: `${verb} the description${of}`, ...versions(old.desc, op.desc) };
  }
  if (op.due === null || op.due === undefined) return { text: `Removed the due date${of}` };
  return { text: `Set the due date${of} to ${formatDue(op.due, dayOf(new Date()))}` };
}

function describeInside(told: Told): Line | null {
  const { op, names, old } = told;
  const list = or(names.list, 'a checklist');
  const item = or(names.item, 'an item');
  switch (op.t) {
    case 'list.add': return { text: inCard(told, `Added the checklist ${quote(op.name)}`) };
    case 'list.set': return { text: inCard(told, op.name === undefined ? `Moved the checklist ${list}` : `Renamed the checklist ${list} to ${quote(op.name)}`) };
    case 'list.remove': return { text: inCard(told, `Removed the checklist ${list}`) };
    case 'check.add': return { text: inCard(told, `Added ${quote(op.text)} to ${list}`) };
    case 'check.remove': return { text: inCard(told, `Removed ${item} from ${list}`) };
    case 'check.set': {
      if (op.text !== undefined) return { text: inCard(told, `Changed ${item} to ${quote(op.text)}`) };
      if (op.done !== undefined) return { text: inCard(told, `${op.done ? 'Ticked' : 'Unticked'} ${item}`) };
      return { text: inCard(told, op.list === undefined ? `Moved ${item}${direction(old.pos, op.pos ?? '')} in ${list}` : `Moved ${item} to ${list}`) };
    }
    case 'comment.add': return { text: inCard(told, 'Wrote a comment') };
    case 'comment.set': return { text: inCard(told, 'Changed a comment'), ...versions(old.text, op.text) };
    case 'comment.remove': return { text: inCard(told, 'Deleted a comment') };
    case 'comment.restore': return { text: inCard(told, 'Brought back a comment') };
    case 'file.add': return { text: inCard(told, `Added the file ${quote(op.name)}`) };
    case 'file.remove': return { text: inCard(told, `Removed the file ${or(names.file, 'with no name')}`) };
    default: return null;
  }
}

function describeBoard({ op, names, old }: Told): Line {
  const col = or(names.col, 'a deleted column');
  const label = or(names.label, 'a deleted label');
  const person = names.person ?? 'somebody';
  switch (op.t) {
    case 'board.set': {
      if (op.name === undefined) return { text: op.color === undefined ? 'Changed what the board notifies' : op.color === null ? 'Removed the color of the board' : 'Changed the color of the board' };
      return { text: old.name === undefined ? `Named the board ${quote(op.name)}` : `Renamed the board ${quote(String(old.name))} to ${quote(op.name)}` };
    }
    case 'col.add': return { text: `Added the column ${quote(op.name)}` };
    case 'col.set': {
      if (op.name !== undefined) return { text: `Renamed the column ${col} to ${quote(op.name)}` };
      if (op.done !== undefined) return { text: op.done ? `The cards in ${col} now count as completed` : `The cards in ${col} no longer count as completed` };
      return { text: `Moved the column ${col}` };
    }
    case 'col.archive': return { text: `Archived the column ${col}` };
    case 'col.restore': return { text: `Took the column ${col} out of the archive` };
    case 'col.purge': return { text: 'Deleted a column forever, with its cards' };
    case 'label.add': return { text: `Created the label ${quote(op.name)}` };
    case 'label.set': return { text: op.name === undefined || op.name === names.label ? `Changed the color of the label ${label}` : `Renamed the label ${label} to ${quote(op.name)}` };
    case 'label.remove': return { text: `Deleted the label ${label}` };
    case 'person.add': return { text: `Added ${op.name} to the people` };
    case 'person.set': return { text: `Renamed ${person} to ${op.name}` };
    case 'person.merge': return { text: `Merged ${person} into another person` };
    case 'person.remove': return { text: `Removed ${person} from the people` };
    default: return { text: 'Changed something' };
  }
}

/** What an op did, in words. `here` if it is told in the history of its card. */
export function describe(entry: LoggedOp, state: BoardState, here = false): Line {
  const { op } = entry;
  if (!op) return { text: 'Something deleted forever' };
  const old = entry.undo.find((back) => back.t === op.t) ?? {};
  // Older entries have no names: today's are better than none.
  const told: Told = { op, names: { ...namesOf(state, state, op), ...entry.names }, old: old as Readonly<Record<string, unknown>>, here };
  return describeCard(told) ?? describeInside(told) ?? describeBoard(told);
}
