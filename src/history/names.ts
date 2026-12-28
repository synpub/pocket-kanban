import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';

/** What an op was about, as it was called then. Later it may be renamed, or be no more. */
export interface Names {
  readonly card?: string;
  readonly col?: string;
  /** The column that the card comes from. */
  readonly from?: string;
  readonly label?: string;
  readonly person?: string;
  readonly list?: string;
  readonly item?: string;
  readonly file?: string;
  /** The card that it depends on. */
  readonly other?: string;
  readonly whiteboard?: string;
}

export const cardOf = (op: Op): string | null => ('card' in op ? op.card : op.t.startsWith('card.') && 'id' in op ? op.id : null);

function inside(before: BoardState, after: BoardState, op: Op): Names {
  if (!('card' in op)) return {};
  const cards = [before.cards[op.card], after.cards[op.card]];
  const find = <T extends { readonly id: string }>(items: (card: NonNullable<(typeof cards)[number]>) => readonly T[], id: string): T | undefined =>
    cards.map((card) => card && items(card).find((item) => item.id === id)).find((item) => item !== undefined);
  if (op.t.startsWith('list.')) return { list: find((card) => card.checklists, op.id)?.name };
  if (op.t.startsWith('file.')) return { file: find((card) => card.files, op.id)?.name };
  if (!op.t.startsWith('check.')) return {};
  const check = find((card) => card.checks, op.id);
  const list = ('list' in op ? op.list : undefined) ?? check?.list;
  return { item: check?.text, list: list === undefined ? undefined : find((card) => card.checklists, list)?.name };
}

/** The names from before a change, or from after it for what was not there yet. */
export function namesOf(before: BoardState, after: BoardState, op: Op): Names {
  if (op.t === 'card.purge' || op.t === 'col.purge') return {};
  const card = cardOf(op);
  const nameIn = (kind: 'cols' | 'labels' | 'people' | 'whiteboards', id: string): string | undefined => (before[kind][id] ?? after[kind][id])?.name;
  const names: Names = {
    card: card === null ? undefined : (before.cards[card] ?? after.cards[card])?.title,
    ...(op.t.startsWith('col.') && 'id' in op ? { col: nameIn('cols', op.id) } : {}),
    ...(op.t === 'card.add' || op.t === 'card.move' ? { col: nameIn('cols', op.col) } : {}),
    ...(op.t === 'card.move' ? { from: before.cols[before.cards[op.id]?.col ?? '']?.name } : {}),
    ...(op.t === 'card.label' ? { label: nameIn('labels', op.label) } : {}),
    ...(op.t.startsWith('label.') && 'id' in op ? { label: nameIn('labels', op.id) } : {}),
    ...(op.t === 'card.assign' || op.t === 'card.order' ? { person: nameIn('people', after.merged[op.person] ?? op.person) } : {}),
    ...(op.t.startsWith('person.') && 'id' in op ? { person: nameIn('people', op.id) } : {}),
    ...(op.t === 'person.merge' ? { person: nameIn('people', op.from) } : {}),
    ...(op.t === 'card.need' ? { other: (before.cards[op.other] ?? after.cards[op.other])?.title } : {}),
    ...(op.t === 'card.place' ? { whiteboard: nameIn('whiteboards', op.whiteboard) } : {}),
    ...(op.t.startsWith('whiteboard.') && 'id' in op ? { whiteboard: nameIn('whiteboards', op.id) } : {}),
    ...inside(before, after, op),
  };
  return Object.fromEntries(Object.entries(names).filter(([, name]) => name !== undefined));
}
