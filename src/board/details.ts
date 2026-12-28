import { KanbanError } from '../errors';
import { newId } from '../model/ids';
import { byPosition, placeAt } from '../model/positions';
import type { Op } from '../model/schema';
import type { BoardState, Card, Check, Checklist, Color } from '../model/types';

type Ops = readonly Op[];

export const checklistsOf = (card: Card): readonly Checklist[] => card.checklists.toSorted(byPosition);
export const checksOf = (card: Card, list: string): readonly Check[] => card.checks.filter((check) => check.list === list).toSorted(byPosition);

function cardOf(state: BoardState, id: string): Card {
  const card = state.cards[id];
  if (!card) throw new KanbanError('invalid-op');
  return card;
}

function place(card: Card, list: string, index: number, moving?: string): { pos: string; ops: Ops } {
  const { pos, moved } = placeAt(checksOf(card, list).filter((check) => check.id !== moving), index);
  return { pos, ops: moved.map((check): Op => ({ t: 'check.set', card: card.id, id: check.id, pos: check.pos })) };
}

export function addChecklist(state: BoardState, id: string, name: string): { readonly id: string; readonly ops: Ops } {
  const { pos, moved } = placeAt(checklistsOf(cardOf(state, id)), Infinity);
  const list = newId();
  return { id: list, ops: [...moved.map((other): Op => ({ t: 'list.set', card: id, ...other })), { t: 'list.add', card: id, id: list, name, pos }] };
}

/** Nothing if it is already gone. */
export const removeCheck = (state: BoardState, card: string, id: string): Ops =>
  (state.cards[card]?.checks.some((check) => check.id === id) ? [{ t: 'check.remove', card, id }] : []);

export const removeChecklist = (state: BoardState, card: string, id: string): Ops =>
  (state.cards[card]?.checklists.some((list) => list.id === id) ? [{ t: 'list.remove', card, id }] : []);

export function addCheck(state: BoardState, id: string, list: string, text: string): Ops {
  const { pos, ops } = place(cardOf(state, id), list, Infinity);
  return [...ops, { t: 'check.add', card: id, list, id: newId(), text, pos }];
}

/** `index` is where the item ends up in `list`, counting the others only. */
export function moveCheck(state: BoardState, id: string, item: string, list: string, index: number): Ops {
  const card = state.cards[id];
  const check = card?.checks.find((other) => other.id === item);
  if (!card || !check || !card.checklists.some((other) => other.id === list)) return [];
  const checks = checksOf(card, list);
  const from = checks.indexOf(check);
  if (from >= 0 && Math.min(Math.max(0, index), checks.length - 1) === from) return [];
  const { pos, ops } = place(card, list, index, item);
  return [...ops, { t: 'check.set', card: id, id: item, pos, ...(list === check.list ? {} : { list }) }];
}

/** One step up or down. From the ends of a checklist, it goes on to the one before or after. */
export function nudgeCheck(state: BoardState, id: string, item: string, step: 1 | -1): Ops {
  const card = state.cards[id];
  const check = card?.checks.find((other) => other.id === item);
  if (!card || !check) return [];
  const checks = checksOf(card, check.list);
  const index = checks.indexOf(check) + step;
  if (checks[index]) return moveCheck(state, id, item, check.list, index);
  const lists = checklistsOf(card);
  const next = lists[lists.findIndex((list) => list.id === check.list) + step];
  return next ? moveCheck(state, id, item, next.id, step > 0 ? 0 : Infinity) : [];
}

export function addLabel(card: string, name: string, color: Color): Ops {
  const id = newId();
  return [{ t: 'label.add', id, name, color }, { t: 'card.label', id: card, label: id, on: true }];
}

/** Typing the name of somebody already there means them, not a second one. */
export function addPerson(state: BoardState, card: string, name: string): Ops {
  const known = Object.values(state.people).find((person) => person.name.toLowerCase() === name.toLowerCase());
  const id = known?.id ?? newId();
  return [...(known ? [] : [{ t: 'person.add', id, name } as const]), { t: 'card.assign', id: card, person: id, on: true }];
}

/** `index` is the place of a person among those assigned to the card: the first is the most responsible. */
export function moveAssignee(state: BoardState, id: string, person: string, index: number): Ops {
  const people = state.cards[id]?.people ?? [];
  const from = people.indexOf(person);
  const at = Math.min(Math.max(0, index), people.length - 1);
  return from < 0 || at === from ? [] : [{ t: 'card.order', id, person, at }];
}

/** From where it is by then, so that quick key presses add up. */
export const nudgeAssignee = (state: BoardState, id: string, person: string, step: 1 | -1): Ops =>
  moveAssignee(state, id, person, (state.cards[id]?.people.indexOf(person) ?? 0) + step);
