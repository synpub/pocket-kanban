import { LIMITS } from '../model/limits';
import type { BoardState, Card } from '../model/types';
import { addItem, removeItem, setItem, updateCard, type Handlers, type Outcome, type Rejection } from './common';
import { currentPerson } from './people';

/** The parts of a card that are lists of items with an ID. */
type ListName = 'checklists' | 'checks' | 'comments' | 'files';

function updateList<K extends ListName>(
  state: BoardState, id: string, list: K, change: (items: Card[K]) => Card[K] | Rejection,
): Outcome {
  return updateCard(state, id, (card) => {
    const next = change(card[list]);
    return typeof next === 'string' ? next : { ...card, [list]: next };
  });
}

function noRoomIn({ checklists, checks }: Card, list: string): Rejection | null {
  if (!checklists.some(({ id }) => id === list)) return 'missing';
  return checks.filter((check) => check.list === list).length >= LIMITS.checks ? 'limit' : null;
}

function mentioned(state: BoardState, ids: readonly string[]): readonly string[] | Rejection {
  const people = [...new Set(ids.map((id) => currentPerson(state, id)))];
  return people.every((id) => state.people[id]) ? people : 'missing';
}

export const detailHandlers: Handlers<
  | 'list.add' | 'list.set' | 'list.remove' | 'check.add' | 'check.set' | 'check.remove' | 'comment.add' | 'comment.set' | 'comment.remove'
  | 'file.add' | 'file.remove'
> = {
  'list.add': (state, { t: _, card, ...list }) => updateList(state, card, 'checklists', (lists) => addItem(lists, list, LIMITS.checklists)),
  'list.set': (state, { t: _, card, id, ...change }) =>
    updateList(state, card, 'checklists', (lists) => setItem(lists, id, (list) => ({ ...list, ...change }))),
  'list.remove': (state, { card, id }) => updateCard(state, card, (now) => {
    const checklists = removeItem(now.checklists, id);
    return typeof checklists === 'string' ? checklists : { ...now, checklists, checks: now.checks.filter((check) => check.list !== id) };
  }),
  'check.add': (state, { t: _, card, ...check }) => updateCard(state, card, (now) => {
    if (now.checks.some(({ id }) => id === check.id)) return 'duplicate';
    return noRoomIn(now, check.list) ?? { ...now, checks: [...now.checks, { ...check, done: false }] };
  }),
  'check.set': (state, { t: _, card, id, ...change }) => updateCard(state, card, (now) => {
    const checks = setItem(now.checks, id, (check) =>
      (change.list === undefined || change.list === check.list ? null : noRoomIn(now, change.list)) ?? { ...check, ...change });
    return typeof checks === 'string' ? checks : { ...now, checks };
  }),
  'check.remove': (state, { card, id }) => updateList(state, card, 'checks', (checks) => removeItem(checks, id)),

  'comment.add': (state, { card, id, text, mentions = [] }, { author, at }) => {
    const people = mentioned(state, mentions);
    if (typeof people === 'string') return people;
    const comment = { id, text, mentions: people, author, at, editedAt: null };
    return updateList(state, card, 'comments', (items) => addItem(items, comment, LIMITS.comments));
  },
  'comment.set': (state, { card, id, text, mentions }, { author, at }) =>
    updateList(state, card, 'comments', (items) => setItem(items, id, (comment) => {
      if (comment.author !== author) return 'not-author';
      const people = mentions ? mentioned(state, mentions) : comment.mentions;
      return typeof people === 'string' ? people : { ...comment, text, mentions: people, editedAt: at };
    })),
  'comment.remove': (state, { card, id }) => updateList(state, card, 'comments', (items) => removeItem(items, id)),

  'file.add': (state, { t: _, card, ...file }, { msg }) =>
    updateList(state, card, 'files', (items) => addItem(items, { ...file, msg }, LIMITS.files)),
  'file.remove': (state, { card, id }) => updateList(state, card, 'files', (items) => removeItem(items, id)),
};
