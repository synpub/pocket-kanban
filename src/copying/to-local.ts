import type { LoggedOp } from '../history/entry';
import { t } from '../i18n';
import { newId } from '../model/ids';
import { isUser, type Op } from '../model/schema';
import type { BoardState, Card, Comment } from '../model/types';
import { actionOf, type LogRow } from '../sync/rows';

/** Who somebody is on a local board, where nobody has an account. */
type Rename = (person: string) => string;

function renamedOp(op: Op, rename: Rename): Op {
  switch (op.t) {
    case 'card.assign': case 'card.order': return { ...op, person: rename(op.person) };
    case 'card.set': case 'comment.add': case 'comment.set': return op.mentions ? { ...op, mentions: op.mentions.map(rename) } : op;
    case 'person.merge': return { ...op, from: rename(op.from), to: rename(op.to) };
    case 'person.add': case 'person.set': return { t: op.t, id: rename(op.id), name: op.name };
    case 'person.remove': case 'person.erase': return { ...op, id: rename(op.id) };
    default: return op;
  }
}

const renamedAuthor = (author: string | null, rename: Rename): string | null => (author === null ? null : rename(author));
const renamedComment = (comment: Comment, rename: Rename): Comment => ({ ...comment, author: renamedAuthor(comment.author, rename), mentions: comment.mentions.map(rename) });
const renamedCard = (card: Card, rename: Rename): Card => ({
  ...card, createdBy: renamedAuthor(card.createdBy, rename), people: card.people.map(rename),
  comments: card.comments.map((comment) => renamedComment(comment, rename)), deletedComments: card.deletedComments.map((comment) => renamedComment(comment, rename)),
});

/** Everybody the board speaks of. The others only have it, and are nobody on a local board. */
function peopleIn(state: BoardState, rows: readonly LogRow[]): ReadonlySet<string> {
  const found = new Set<string>();
  const note: Rename = (person) => {
    found.add(person);
    return person;
  };
  for (const card of Object.values(state.cards)) renamedCard(card, note);
  Object.values(state.merged).forEach(note);
  for (const { author, entries } of rows) {
    renamedAuthor(author, note);
    for (const { op, undo } of entries) for (const one of [...(op ? [op] : []), ...undo]) renamedOp(one, note);
  }
  return found;
}

export interface AsLocal {
  readonly state: BoardState;
  readonly log: readonly LoggedOp[];
}

/**
 * A shared board as a local one (F2-249). Its users become people typed in by hand, with new IDs: whoever is "you" on a
 * local board wrote none of what is there. `rows` is its history from the beginning. What the server did by itself was
 * only to say who has an account.
 */
export function toLocal(state: BoardState, rows: readonly LogRow[]): AsLocal {
  const done = rows.filter(({ author }) => author !== null);
  const known = new Map([...peopleIn(state, done)].filter(isUser).map((user) => [user, newId()]));
  const rename: Rename = (person) => known.get(person) ?? person;
  const people = Object.values(state.people).filter(({ id }) => !isUser(id) || known.has(id))
    .map(({ id, name, erased }) => ({ id: rename(id), name: erased ? t.org.formerMember : name }));
  return {
    state: {
      ...state, people: Object.fromEntries(people.map((person) => [person.id, person])),
      merged: Object.fromEntries(Object.entries(state.merged).map(([from, to]) => [from, rename(to)])),
      cards: Object.fromEntries(Object.entries(state.cards).map(([id, card]) => [id, renamedCard(card, rename)])),
    },
    log: done.flatMap((row) => actionOf(state.id, row)).map((entry) => ({
      ...entry, author: renamedAuthor(entry.author, rename), op: entry.op && renamedOp(entry.op, rename), undo: entry.undo.map((op) => renamedOp(op, rename)),
    })),
  };
}
