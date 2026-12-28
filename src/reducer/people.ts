import { LIMITS } from '../model/limits';
import { isUser } from '../model/schema';
import type { BoardState, Card, Comment, OpContext, Person } from '../model/types';
import { mapCards, without, size, type Handlers } from './common';

/** Written in place of a name that was erased, until each interface says it in its own language. */
export const ERASED = '—';

/**
 * Cards may be assigned to a person by someone who has not seen that they were merged. Renaming or
 * removing the old person, instead, must not reach the one they were merged into.
 */
export const currentPerson = (state: BoardState, id: string): string => state.merged[id] ?? id;

/** Only the server can touch those who have an account: nobody can take the place of somebody else. */
const mayTouch = (id: string, { author, shared }: OpContext): boolean => !isUser(id) || (shared === true && author === null);

/** A name typed in by hand cannot take the nickname of somebody. */
const nicknamed = (id: string, nickname: string | undefined): Pick<Person, 'nickname'> => (nickname !== undefined && isUser(id) ? { nickname } : {});

/** Replaces a person in a card, or removes them if `to` is null. */
function replacePerson(card: Card, from: string, to: string | null): Card {
  const swap = (ids: readonly string[]): readonly string[] =>
    (ids.includes(from) ? [...new Set(ids.flatMap((id) => (id === from ? to ?? [] : id)))] : ids);
  const people = swap(card.people);
  const mentions = [...card.comments, ...card.deletedComments].some((comment) => comment.mentions.includes(from));
  if (people === card.people && !mentions) return card;
  const inComments = (comments: readonly Comment[]): readonly Comment[] => comments.map((comment) => ({ ...comment, mentions: swap(comment.mentions) }));
  return { ...card, people, comments: inComments(card.comments), deletedComments: inComments(card.deletedComments) };
}

export const peopleHandlers: Handlers<
  'label.add' | 'label.set' | 'label.remove' | 'person.add' | 'person.set' | 'person.merge' | 'person.remove' | 'person.erase'
> = {
  'label.add': (state, { id, name, color }) => {
    if (state.labels[id]) return 'duplicate';
    if (size(state.labels) >= LIMITS.labels) return 'limit';
    return { ...state, labels: { ...state.labels, [id]: { id, name, color } } };
  },
  'label.set': (state, { t: _, id, ...change }) => {
    const label = state.labels[id];
    return label ? { ...state, labels: { ...state.labels, [id]: { ...label, ...change } } } : 'missing';
  },
  'label.remove': (state, { id }) => {
    if (!state.labels[id]) return 'missing';
    const cards = mapCards(state, (card) =>
      (card.labels.includes(id) ? { ...card, labels: card.labels.filter((label) => label !== id) } : card));
    return { ...state, labels: without(state.labels, (label) => label === id), cards };
  },

  'person.add': (state, { id, name, nickname }, context) => {
    if (!mayTouch(id, context)) return 'not-allowed';
    if (state.people[id] || state.merged[id]) return 'duplicate';
    if (!isUser(id) && Object.keys(state.people).filter((other) => !isUser(other)).length >= LIMITS.people) return 'limit';
    return { ...state, people: { ...state.people, [id]: { id, name, ...nicknamed(id, nickname) } } };
  },
  'person.set': (state, { id, name, nickname }, context) => {
    if (!mayTouch(id, context)) return 'not-allowed';
    if (!state.people[id]) return 'missing';
    const { nickname: _, ...person } = state.people[id];
    return { ...state, people: { ...state.people, [id]: { ...person, name, ...nicknamed(id, nickname) } } };
  },
  'person.merge': (state, { from, to }) => {
    const target = currentPerson(state, to);
    if (from === target || isUser(from)) return 'not-allowed';
    if (!state.people[from] || !state.people[target]) return 'missing';
    const merged = Object.fromEntries(Object.entries(state.merged).map(([old, now]) => [old, now === from ? target : now]));
    return {
      ...state,
      people: without(state.people, (id) => id === from),
      merged: { ...merged, [from]: target },
      cards: mapCards(state, (card) => replacePerson(card, from, target)),
    };
  },
  'person.remove': (state, { id }) => {
    if (isUser(id)) return 'not-allowed';
    if (!state.people[id]) return 'missing';
    return {
      ...state,
      people: without(state.people, (other) => other === id),
      cards: mapCards(state, (card) => replacePerson(card, id, null)),
    };
  },
  'person.erase': (state, { id }, context) => {
    if (!isUser(id) || !mayTouch(id, context)) return 'not-allowed';
    return state.people[id] ? { ...state, people: { ...state.people, [id]: { id, name: ERASED, erased: true } } } : 'missing';
  },
};
