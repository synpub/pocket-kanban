import { LIMITS } from '../model/limits';
import { reaches } from '../model/needs';
import { mapCards, putAt, size, toggle, updateCard, without, type Handlers } from './common';
import type { BoardState } from '../model/types';
import { currentPerson } from './people';

/** Without some cards, also where others depended on them. */
export function withoutCards(state: BoardState, gone: ReadonlySet<string>): BoardState['cards'] {
  const cards = without(state.cards, (id) => gone.has(id));
  return mapCards({ ...state, cards }, (card) => (card.needs.some((id) => gone.has(id)) ? { ...card, needs: card.needs.filter((id) => !gone.has(id)) } : card));
}

export const cardHandlers: Handlers<
  | 'card.add' | 'card.set' | 'card.move' | 'card.archive' | 'card.restore' | 'card.purge' | 'card.label' | 'card.assign' | 'card.order' | 'card.need'
> = {
  'card.add': (state, { id, col, pos, title, desc = '', due = null, estimate = null }, { author, at }) => {
    // Not even a column: once deleted forever, each ID is there only once.
    if (state.cards[id] || state.cols[id] || state.purged.includes(id)) return 'duplicate';
    if (!state.cols[col]) return 'missing';
    if (size(state.cards) >= LIMITS.cards) return 'limit';
    const card = {
      id, col, pos, title, desc, due, estimate, labels: [], people: [], checklists: [], checks: [], comments: [], deletedComments: [], files: [], needs: [], places: {}, color: null,
      archived: false, createdAt: at, createdBy: author,
    };
    return { ...state, cards: { ...state.cards, [id]: card } };
  },
  'card.set': (state, { t: _, id, mentions: __, ...change }) => updateCard(state, id, (card) => ({ ...card, ...change })),
  'card.move': (state, { id, col, pos }) =>
    updateCard(state, id, (card) => (state.cols[col] ? { ...card, col, pos } : 'missing')),
  'card.archive': (state, { id }) => updateCard(state, id, (card) => ({ ...card, archived: true })),
  'card.restore': (state, { id }) => updateCard(state, id, (card) => ({ ...card, archived: false })),
  'card.purge': (state, { id }) => {
    const card = state.cards[id];
    if (!card) return 'missing';
    if (!card.archived) return 'not-archived';
    return { ...state, cards: withoutCards(state, new Set([id])), purged: [...state.purged, id] };
  },
  'card.label': (state, { id, label, on }) => updateCard(state, id, (card) => {
    if (!state.labels[label]) return 'missing';
    const labels = toggle(card.labels, label, on, LIMITS.cardLabels);
    return typeof labels === 'string' ? labels : { ...card, labels };
  }),
  'card.assign': (state, { id, person, on, at }) => updateCard(state, id, (card) => {
    const current = currentPerson(state, person);
    if (!state.people[current]) return 'missing';
    const people = on ? putAt(card.people, current, at, LIMITS.cardPeople) : toggle(card.people, current, false, LIMITS.cardPeople);
    return typeof people === 'string' ? people : { ...card, people };
  }),
  // Not `card.assign`: somebody else may have taken them off in the meantime, and changing the order must not bring them back.
  'card.order': (state, { id, person, at }) => updateCard(state, id, (card) => {
    const current = currentPerson(state, person);
    if (!current || !card.people.includes(current)) return 'missing';
    const people = card.people.filter((other) => other !== current).toSpliced(at, 0, current);
    return people.indexOf(current) === card.people.indexOf(current) ? card : { ...card, people };
  }),
  'card.need': (state, { id, other, on }) => updateCard(state, id, (card) => {
    if (!state.cards[other]) return 'missing';
    if (card.needs.includes(other) === on) return card;
    if (on && (id === other || reaches(state.cards, other, id))) return 'not-allowed';
    const needs = toggle(card.needs, other, on, LIMITS.needs);
    return typeof needs === 'string' ? needs : { ...card, needs };
  }),
};
