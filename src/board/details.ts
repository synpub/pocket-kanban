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

/** Puts back what was removed, with the same IDs: they are free again. */
const restoreChecks = (card: string, checks: readonly Check[]): Ops => checks.flatMap(({ id, list, text, pos, done }): Op[] => [
  { t: 'check.add', card, list, id, text, pos }, ...(done ? [{ t: 'check.set', card, id, done } as const] : []),
]);

/** Null if it is already gone. */
export function removeCheck(state: BoardState, card: string, id: string): { readonly ops: Ops; readonly undo: Ops } | null {
  const check = state.cards[card]?.checks.find((other) => other.id === id);
  return check ? { ops: [{ t: 'check.remove', card, id }], undo: restoreChecks(card, [check]) } : null;
}

export function removeChecklist(state: BoardState, card: string, id: string): { readonly ops: Ops; readonly undo: Ops } | null {
  const now = state.cards[card];
  const list = now?.checklists.find((other) => other.id === id);
  if (!now || !list) return null;
  return { ops: [{ t: 'list.remove', card, id }], undo: [{ t: 'list.add', card, ...list }, ...restoreChecks(card, checksOf(now, id))] };
}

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
