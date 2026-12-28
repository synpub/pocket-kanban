import { LIMITS } from '../model/limits';
import { mapCards, size, updateCard, without, type Handlers } from './common';

/** Each card knows where it is: moving a note changes only that card. */
export const whiteboardHandlers: Handlers<'whiteboard.add' | 'whiteboard.set' | 'whiteboard.remove' | 'card.place'> = {
  'whiteboard.add': (state, { id, name, background }) => {
    if (state.whiteboards[id]) return 'duplicate';
    if (size(state.whiteboards) >= LIMITS.whiteboards) return 'limit';
    return { ...state, whiteboards: { ...state.whiteboards, [id]: { id, name, background } } };
  },
  'whiteboard.set': (state, { id, name }) => {
    const whiteboard = state.whiteboards[id];
    return whiteboard ? { ...state, whiteboards: { ...state.whiteboards, [id]: { ...whiteboard, name } } } : 'missing';
  },
  'whiteboard.remove': (state, { id }) => {
    if (!state.whiteboards[id]) return 'missing';
    const cards = mapCards(state, (card) => (card.places[id] ? { ...card, places: without(card.places, (other) => other === id) } : card));
    return { ...state, whiteboards: without(state.whiteboards, (other) => other === id), cards };
  },
  'card.place': (state, { id, whiteboard, at }) => updateCard(state, id, (card) => {
    if (!state.whiteboards[whiteboard]) return 'missing';
    const now = card.places[whiteboard];
    if (at === null) return now ? { ...card, places: without(card.places, (other) => other === whiteboard) } : card;
    if (!now && Object.values(state.cards).filter((other) => other.places[whiteboard]).length >= LIMITS.notes) return 'limit';
    return now?.x === at.x && now.y === at.y ? card : { ...card, places: { ...card.places, [whiteboard]: at } };
  }),
};
