import { completeState, emptyState } from '../model/state';
import type { BoardState, Card } from '../model/types';

/** A piece of the text of a block. A board is made of blocks of cards, and one for the rest. */
export interface Piece { readonly block: number; readonly text: string }

/** The block where everything is that is not a card. */
export const REST = -1;

/** The board, from the pieces of all its blocks in order. */
export function assemble(id: string, pieces: readonly Piece[]): BoardState {
  const texts = new Map<number, string>();
  for (const { block, text } of pieces) texts.set(block, (texts.get(block) ?? '') + text);
  const cards = [...texts].filter(([block]) => block !== REST).map(([, text]) => JSON.parse(text) as Record<string, Card>);
  return completeState({ ...emptyState(id), ...JSON.parse(texts.get(REST) ?? '{}') as Partial<BoardState>, cards: Object.assign({}, ...cards) as Record<string, Card> });
}
