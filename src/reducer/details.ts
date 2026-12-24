import { LIMITS } from '../model/limits';
import type { BoardState, Card } from '../model/types';
import { addItem, removeItem, setItem, updateCard, type Handlers, type Outcome, type Rejection } from './common';
import { currentPerson } from './people';

/** The parts of a card that are lists of items with an ID. */
type ListName = 'checklist' | 'comments' | 'files';

function updateList<K extends ListName>(
  state: BoardState, id: string, list: K, change: (items: Card[K]) => Card[K] | Rejection,
): Outcome {
  return updateCard(state, id, (card) => {
    const next = change(card[list]);
    return typeof next === 'string' ? next : { ...card, [list]: next };
  });
}

function mentioned(state: BoardState, ids: readonly string[]): readonly string[] | Rejection {
  const people = [...new Set(ids.map((id) => currentPerson(state, id)))];
  return people.every((id) => state.people[id]) ? people : 'missing';
}

export const detailHandlers: Handlers<
  | 'check.add' | 'check.set' | 'check.remove' | 'comment.add' | 'comment.set' | 'comment.remove'
  | 'file.add' | 'file.remove'
> = {
  'check.add': (state, { card, id, text, pos }) =>
    updateList(state, card, 'checklist', (items) => addItem(items, { id, text, pos, done: false }, LIMITS.checklist)),
  'check.set': (state, { t: _, card, id, ...change }) =>
    updateList(state, card, 'checklist', (items) => setItem(items, id, (item) => ({ ...item, ...change }))),
  'check.remove': (state, { card, id }) => updateList(state, card, 'checklist', (items) => removeItem(items, id)),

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
