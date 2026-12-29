import { reuseEqual } from '../board/reuse';
import { isUser, type Op, type OpOf } from '../model/schema';
import type { BoardState, Card, Check, ForecastRules } from '../model/types';
import { columnChange } from '../reducer/board';

type Ops = readonly Op[];
type Fields = Readonly<Record<string, unknown>>;

/** The fields that `change` makes different in `item`, with the value they have now. Null if there are none. */
function previous(item: object, change: object): Fields | null {
  const now = item as Fields;
  const fields = Object.entries(change).filter(([key, value]) => !Object.is(now[key], value)).map(([key]) => [key, now[key]] as const);
  return fields.length ? Object.fromEntries(fields) : null;
}

/** An op of the same type and on the same thing, with the values from before. */
function setBack(op: Op, item: object | undefined, change: object): Ops {
  const fields = item && previous(item, change);
  if (!fields) return [];
  const { t, id, card } = op as { t: string; id?: string; card?: string };
  return [{ t, ...(card ? { card } : {}), id, ...fields } as unknown as Op];
}

const restoreCheck = (card: string, { id, list, text, pos, done }: Check): Ops => [
  { t: 'check.add', card, list, id, text, pos }, ...(done ? [{ t: 'check.set', card, id, done } as const] : []),
];

/** On a card, or no longer on it: at the place that they had, unless it was the last. */
function setPersonBack(card: Card, id: string, person: string): Op {
  const at = card.people.indexOf(person);
  return { t: 'card.assign', id, person, on: true, ...(at === card.people.length - 1 ? {} : { at }) };
}

function setAssignedBack(card: Card, { id, person, on }: OpOf<'card.assign'>): Ops {
  if (card.people.includes(person) === on) return [];
  return [on ? { t: 'card.assign', id, person, on: false } : setPersonBack(card, id, person)];
}

function setOrderBack({ people }: Card, op: OpOf<'card.order'>): Ops {
  const from = people.indexOf(op.person);
  return Math.min(op.at, people.length - 1) === from ? [] : [{ ...op, at: from }];
}

/** Always in the same order, wherever the board was read from. */
const cardsWith = (state: BoardState, has: (card: Card) => boolean): readonly Card[] => Object.values(state.cards).filter(has).sort((a, b) => (a.id < b.id ? -1 : 1));

function setBoardBack(state: BoardState, op: OpOf<'board.set'>): Ops {
  // A board always has a name: it cannot go back to when it had none.
  const name = op.name === undefined || op.name === state.name || !state.name ? {} : { name: state.name };
  const color = op.color === undefined || op.color === state.color ? {} : { color: state.color };
  const description = op.description === undefined || op.description === state.description ? {} : { description: state.description };
  const forecast = op.forecast === undefined || reuseEqual(state.forecast, op.forecast as ForecastRules) === state.forecast ? {} : { forecast: { ...state.forecast, days: [...state.forecast.days] } };
  const change = { ...name, ...color, ...description, ...forecast };
  return Object.keys(change).length ? [{ t: 'board.set', ...change }] : [];
}

function invertInCard(card: Card, op: Op): Ops {
  switch (op.t) {
    case 'card.set': { const { t: _, id: __, mentions: ___, ...change } = op; return setBack(op, card, change); }
    case 'card.move': return card.col === op.col && card.pos === op.pos ? [] : [{ t: 'card.move', id: op.id, col: card.col, pos: card.pos }];
    case 'card.place': {
      const now = card.places[op.whiteboard] ?? null;
      return now?.x === op.at?.x && now?.y === op.at?.y ? [] : [{ ...op, at: now }];
    }
    case 'card.archive': return card.archived ? [] : [{ t: 'card.restore', id: op.id }];
    case 'card.restore': return card.archived ? [{ t: 'card.archive', id: op.id }] : [];
    case 'list.add': return [{ t: 'list.remove', card: op.card, id: op.id }];
    case 'list.set': { const { t: _, id, card: __, ...change } = op; return setBack(op, card.checklists.find((list) => list.id === id), change); }
    case 'list.remove': {
      const list = card.checklists.find((other) => other.id === op.id);
      return list ? [{ t: 'list.add', card: op.card, ...list }, ...card.checks.filter((check) => check.list === op.id).flatMap((check) => restoreCheck(op.card, check))] : [];
    }
    case 'check.add': return [{ t: 'check.remove', card: op.card, id: op.id }];
    case 'check.set': { const { t: _, id, card: __, ...change } = op; return setBack(op, card.checks.find((check) => check.id === id), change); }
    case 'check.remove': return card.checks.filter((check) => check.id === op.id).flatMap((check) => restoreCheck(op.card, check));
    case 'comment.add': case 'comment.restore': return [{ t: 'comment.remove', card: op.card, id: op.id }];
    case 'comment.set': return card.comments.filter((comment) => comment.id === op.id && (comment.text !== op.text || op.mentions))
      .map(({ id, text, mentions }) => ({ t: 'comment.set', card: op.card, id, text, ...(op.mentions ? { mentions: [...mentions] } : {}) }));
    case 'comment.remove': return [{ t: 'comment.restore', card: op.card, id: op.id }];
    case 'file.add': return [{ t: 'file.remove', card: op.card, id: op.id }];
    case 'file.remove': return card.files.filter((file) => file.id === op.id).map((file) => ({ t: 'file.add', card: op.card, ...file }));
    default: return [];
  }
}

/**
 * The ops that take back `op`, a valid one, given the board just before it. None if it changes
 * nothing, or cannot be taken back.
 */
export function invert(state: BoardState, op: Op): Ops {
  switch (op.t) {
    case 'board.set': return setBoardBack(state, op);
    // Others may have put something in it: it goes to the archive, with all it has.
    case 'col.add': return [{ t: 'col.archive', id: op.id }];
    case 'card.add': return [{ t: 'card.archive', id: op.id }];
    case 'col.set': { const { t: _, id, ...change } = op; return setBack(op, state.cols[id], columnChange(change)); }
    case 'col.archive': return state.cols[op.id]?.archived ? [] : [{ t: 'col.restore', id: op.id }];
    case 'col.restore': return state.cols[op.id]?.archived ? [{ t: 'col.archive', id: op.id }] : [];
    case 'card.label': return state.cards[op.id]!.labels.includes(op.label) === op.on ? [] : [{ ...op, on: !op.on }];
    case 'card.assign': return setAssignedBack(state.cards[op.id]!, { ...op, person: state.merged[op.person] ?? op.person });
    case 'card.order': return setOrderBack(state.cards[op.id]!, { ...op, person: state.merged[op.person] ?? op.person });
    case 'card.need': return state.cards[op.id]!.needs.includes(op.other) === op.on ? [] : [{ ...op, on: !op.on }];
    case 'whiteboard.add': return [{ t: 'whiteboard.remove', id: op.id }];
    case 'whiteboard.set': return setBack(op, state.whiteboards[op.id], { name: op.name });
    case 'whiteboard.remove': return [{ t: 'whiteboard.add', ...state.whiteboards[op.id]! },
      ...cardsWith(state, (card) => card.places[op.id] !== undefined).map(({ id, places }): Op => ({ t: 'card.place', id, whiteboard: op.id, at: places[op.id]! }))];
    case 'label.add': return [{ t: 'label.remove', id: op.id }];
    case 'label.set': { const { t: _, id, ...change } = op; return setBack(op, state.labels[id], change); }
    case 'label.remove': return [{ t: 'label.add', ...state.labels[op.id]! },
      ...cardsWith(state, (card) => card.labels.includes(op.id)).map(({ id }): Op => ({ t: 'card.label', id, label: op.id, on: true }))];
    // Those who have an account are up to the server.
    case 'person.add': return isUser(op.id) ? [] : [{ t: 'person.remove', id: op.id }];
    case 'person.set': return isUser(op.id) ? [] : setBack(op, state.people[op.id], { name: op.name });
    case 'person.remove': return [{ t: 'person.add', ...state.people[op.id]! },
      ...cardsWith(state, (card) => card.people.includes(op.id)).map((card) => setPersonBack(card, card.id, op.id))];
    default: {
      const card = state.cards['card' in op ? op.card : 'id' in op ? op.id : ''];
      return card ? invertInCard(card, op) : [];
    }
  }
}
