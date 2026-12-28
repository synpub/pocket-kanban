import { FINAL } from '../../../src/history/final';
import { isUser, type Op } from '../../../src/model/schema';
import type { BoardState, Card, Comment } from '../../../src/model/types';
import type { LogRow, RowEntry } from '../../../src/sync/rows';

/**
 * What a local board may say about people. Nobody has an account there: only the admin who copies it is a user of the
 * server, as the author of what was done by "You". The names that were typed in are only names, and may be the authors
 * of what comes from another board (F2-245, F2-249).
 */
const mayBeAuthor = (author: string | null, owner: string): boolean => author === owner || (author !== null && !isUser(author));

function peopleIn(op: Op): readonly string[] {
  if (op.t === 'card.assign' || op.t === 'card.order') return [op.person];
  if (op.t === 'person.merge') return [op.from, op.to];
  if (op.t === 'person.add' || op.t === 'person.set' || op.t === 'person.remove' || op.t === 'person.erase') return [op.id];
  return (op.t === 'card.set' || op.t === 'comment.add' || op.t === 'comment.set') && op.mentions ? op.mentions : [];
}

const isLocal = (op: Op): boolean => op.t !== 'person.erase' && !peopleIn(op).some(isUser);
const isGood = ({ op, undo }: RowEntry): boolean => (op === null || isLocal(op)) && undo.every((back) => isLocal(back) && !FINAL.has(back.t));

/** The batches as they are kept, or null if they cannot be of a local board. The clock of who sends them may be ahead. */
export function acceptRows(rows: readonly LogRow[], owner: string, now: number): readonly LogRow[] | null {
  const isWhole = new Set(rows.map(({ batch }) => batch)).size === rows.length;
  if (!isWhole || !rows.every(({ author, entries }) => mayBeAuthor(author, owner) && entries.every(isGood))) return null;
  return rows.map(({ first, batch, author, at, kind, entries }) => ({ first, batch, author, at: Math.min(at, now), kind, entries }));
}

/** The same, for the board itself, which already holds together. */
export function acceptState(state: BoardState, owner: string, now: number): BoardState | null {
  const cards = Object.values(state.cards);
  const authors = cards.flatMap(({ createdBy, comments, deletedComments }) => [createdBy, ...[...comments, ...deletedComments].map(({ author }) => author)]);
  const people = [...Object.keys(state.people), ...Object.entries(state.merged).flat()];
  if (people.some(isUser) || !authors.every((author) => mayBeAuthor(author, owner))) return null;
  const inTime = (comment: Comment): Comment => ({ ...comment, at: Math.min(comment.at, now), editedAt: comment.editedAt && Math.min(comment.editedAt, now) });
  const accept = (card: Card): Card => ({
    ...card, createdAt: Math.min(card.createdAt, now), comments: card.comments.map(inTime), deletedComments: card.deletedComments.map(inTime),
  });
  return { ...state, cards: Object.fromEntries(cards.map((card) => [card.id, accept(card)])) };
}
