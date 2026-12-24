import { LIMITS } from '../model/limits';
import { size, toggle, updateCard, without, type Handlers } from './common';
import { currentPerson } from './people';

export const cardHandlers: Handlers<
  | 'card.add' | 'card.set' | 'card.move' | 'card.archive' | 'card.restore' | 'card.purge' | 'card.label' | 'card.assign'
> = {
  'card.add': (state, { id, col, pos, title, desc = '', due = null }, { author, at }) => {
    if (state.cards[id] || state.purged.includes(id)) return 'duplicate';
    if (!state.cols[col]) return 'missing';
    if (size(state.cards) >= LIMITS.cards) return 'limit';
    const card = {
      id, col, pos, title, desc, due, labels: [], people: [], checklists: [], checks: [], comments: [], deletedComments: [], files: [],
      archived: false, createdAt: at, createdBy: author,
    };
    return { ...state, cards: { ...state.cards, [id]: card } };
  },
  'card.set': (state, { t: _, id, ...change }) => updateCard(state, id, (card) => ({ ...card, ...change })),
  'card.move': (state, { id, col, pos }) =>
    updateCard(state, id, (card) => (state.cols[col] ? { ...card, col, pos } : 'missing')),
  'card.archive': (state, { id }) => updateCard(state, id, (card) => ({ ...card, archived: true })),
  'card.restore': (state, { id }) => updateCard(state, id, (card) => ({ ...card, archived: false })),
  'card.purge': (state, { id }) => {
    const card = state.cards[id];
    if (!card) return 'missing';
    if (!card.archived) return 'not-archived';
    return { ...state, cards: without(state.cards, (other) => other === id), purged: [...state.purged, id] };
  },
  'card.label': (state, { id, label, on }) => updateCard(state, id, (card) => {
    if (!state.labels[label]) return 'missing';
    const labels = toggle(card.labels, label, on, LIMITS.cardLabels);
    return typeof labels === 'string' ? labels : { ...card, labels };
  }),
  'card.assign': (state, { id, person, on }) => updateCard(state, id, (card) => {
    const current = currentPerson(state, person);
    if (!state.people[current]) return 'missing';
    const people = toggle(card.people, current, on, LIMITS.cardPeople);
    return typeof people === 'string' ? people : { ...card, people };
  }),
};
