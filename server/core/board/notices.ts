import { inOrder, NOTICE_KINDS, USUAL_WISHES, type NoticeKind } from '../../../src/org/notices';
import type { Op } from '../../../src/model/schema';
import type { BoardState } from '../../../src/model/types';
import type { RowEntry } from '../../../src/sync/rows';
import type { Db } from '../ports';
import type { BoardPerson, NewsForOrg, Notice } from './ports';

interface Event {
  readonly kind: NoticeKind;
  readonly card: string;
  /** Null is everybody. */
  readonly people: readonly string[] | null;
}

function mentionsIn(op: Op, undo: readonly Op[]): readonly string[] {
  const [back] = undo;
  // Only for what is new in the description: the same one, sent again, tells nobody.
  if (op.t === 'card.set') return op.desc === undefined || (back?.t === 'card.set' && back.desc === op.desc) ? [] : op.mentions ?? [];
  if (op.t !== 'comment.add' && op.t !== 'comment.set') return [];
  const before = back?.t === 'comment.set' ? back.mentions ?? [] : [];
  return (op.mentions ?? []).filter((person) => !before.includes(person));
}

/** To a column where cards are completed, from one where they are not. In the end, whatever happened in between. */
function isCompleted(state: BoardState, op: Extract<Op, { t: 'card.move' }>, back: Op | undefined): boolean {
  const from = back?.t === 'card.move' ? state.cols[back.col] : undefined;
  return state.cards[op.id]?.col === op.col && state.cols[op.col]?.done === true && !from?.done;
}

/** What each op says, to whom. */
function eventsOf(state: BoardState, { op, undo, quiet }: RowEntry): readonly Event[] {
  if (!op || quiet) return [];
  switch (op.t) {
    case 'card.assign': return op.on ? [{ kind: 'assigned', card: op.id, people: [op.person] }] : [];
    case 'card.set': return [{ kind: 'mentioned', card: op.id, people: mentionsIn(op, undo) }];
    case 'card.add': return [{ kind: 'created', card: op.id, people: null }];
    case 'card.move': return isCompleted(state, op, undo[0]) ? [{ kind: 'done', card: op.id, people: null }] : [];
    case 'comment.add': return [{ kind: 'mentioned', card: op.card, people: mentionsIn(op, undo) }, { kind: 'commented', card: op.card, people: null }];
    case 'comment.set': return [{ kind: 'mentioned', card: op.card, people: mentionsIn(op, undo) }];
    default: return [];
  }
}

/** For one person: one kind for each card, the most important. */
function kindsFor({ id, wishes = USUAL_WISHES }: BoardPerson, events: readonly Event[]): ReadonlyMap<string, NoticeKind> {
  const found = new Map<string, NoticeKind>();
  for (const { kind, card, people } of events) {
    if (!wishes.includes(kind) || (people && !people.includes(id))) continue;
    const known = found.get(card);
    if (!known || NOTICE_KINDS.indexOf(kind) < NOTICE_KINDS.indexOf(known)) found.set(card, kind);
  }
  return found;
}

export interface Told {
  readonly state: BoardState;
  readonly people: Iterable<BoardPerson>;
  /** What one person has just done, in one go. */
  readonly by: { readonly first: number; readonly at: number; readonly author: string; readonly entries: readonly RowEntry[] };
}

/** Whom to tell, and what: the same thing about many cards is told once, with their number (F2-280). */
export function noticesOf({ state, people, by: { first, at, author, entries } }: Told): readonly Notice[] {
  const events = entries.flatMap((entry) => eventsOf(state, entry)).filter(({ card }) => state.cards[card]);
  if (!events.length) return [];
  const notices = new Map<string, Notice & { readonly people: string[] }>();
  for (const person of people) {
    if (person.id === author) continue;
    const kinds = kindsFor(person, events);
    for (const kind of inOrder([...kinds.values()])) {
      const cards = [...kinds].flatMap(([card, its]) => (its === kind ? [card] : []));
      const [card, more] = [cards[0]!, cards.length - 1];
      const key = `${kind} ${card} ${more}`;
      const known = notices.get(key);
      if (known) known.people.push(person.id);
      else notices.set(key, { seq: first, at, author, kind, card, title: state.cards[card]!.title, more, people: [person.id] });
    }
  }
  return [...notices.values()];
}

/** In the same transaction as what they are about: they wait here until the Org has them. */
export const putInOutbox = (db: Db, news: NewsForOrg): void => { db.all('INSERT INTO outbox (text) VALUES (?)', JSON.stringify(news)); };

/** How many at a time. */
const LOT = 50;
/** In the order in which they happened. */
export async function emptyOutbox(db: Db, give: (news: readonly NewsForOrg[]) => Promise<void>, isOver: () => boolean): Promise<void> {
  for (;;) {
    const rows = db.all<{ n: number; text: string }>('SELECT n, text FROM outbox ORDER BY n LIMIT ?', LOT);
    if (!rows.length) return;
    await give(rows.map(({ text }) => JSON.parse(text) as NewsForOrg));
    // It may have been deleted meanwhile, with all its tables.
    if (isOver()) return;
    db.all('DELETE FROM outbox WHERE n <= ?', rows.at(-1)!.n);
  }
}
