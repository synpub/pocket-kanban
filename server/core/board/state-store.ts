import type { BoardState, Card } from '../../../src/model/types';
import { REST, type Piece } from '../../../src/sync/pieces';
import type { Db } from '../ports';
import { cutText } from './long-text';

const BLOCKS = 64;

export function blockOf(id: string): number {
  let hash = 0;
  for (let n = 0; n < id.length; n += 1) hash = (hash * 31 + id.charCodeAt(n)) >>> 0;
  return hash % BLOCKS;
}

export const readPieces = (db: Db): readonly Piece[] => db.all<Piece>('SELECT block, text FROM blocks ORDER BY block, n');

/** Gives back how long it is, in characters. */
function write(db: Db, block: number, content: object): number {
  const pieces = cutText(JSON.stringify(content));
  pieces.forEach((text, n) => db.all('INSERT OR REPLACE INTO blocks (block, n, text) VALUES (?, ?, ?)', block, n, text));
  // Only a block that was longer has them: looking for them costs nothing if there are none.
  db.all('DELETE FROM blocks WHERE block = ? AND n >= ?', block, pieces.length);
  return pieces.reduce((sum, { length }) => sum + length, 0);
}

/** How long each block is, in characters. */
export type Sizes = ReadonlyMap<number, number>;
export function sizesOf(pieces: readonly Piece[]): Sizes {
  const sizes = new Map<number, number>();
  for (const { block, text } of pieces) sizes.set(block, (sizes.get(block) ?? 0) + text.length);
  return sizes;
}
export const totalOf = (sizes: Sizes): number => [...sizes.values()].reduce((sum, size) => sum + size, 0);

/**
 * Writes only what has changed: the reducer gives new objects for that, and only for that. Gives back the sizes of what
 * it has written. To be used in a transaction.
 */
export function saveState(db: Db, before: BoardState, after: BoardState): Sizes {
  const sizes = new Map<number, number>();
  const { cards, ...rest } = after;
  if (Object.entries(rest).some(([key, value]) => before[key as keyof BoardState] !== value)) sizes.set(REST, write(db, REST, rest));
  if (before.cards === cards) return sizes;
  const ids = new Set([...Object.keys(before.cards), ...Object.keys(cards)]);
  const changed = new Set([...ids].filter((id) => before.cards[id] !== cards[id]).map(blockOf));
  const contents = new Map<number, Record<string, Card>>([...changed].map((block) => [block, {}]));
  for (const [id, card] of Object.entries(cards)) {
    const content = contents.get(blockOf(id));
    if (content) content[id] = card;
  }
  for (const [block, content] of contents) sizes.set(block, write(db, block, content));
  return sizes;
}
