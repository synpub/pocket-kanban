import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { LIMITS } from './limits';

export interface Placed {
  readonly id: string;
  readonly pos: string;
}

export interface Placement {
  /** Where the new item goes. */
  readonly pos: string;
  /** Items already in the list that must move too, without changing order. */
  readonly moved: readonly Placed[];
}

/** By character code, not by language: every client must get the same order. */
export function byPosition(a: Placed, b: Placed): number {
  if (a.pos !== b.pos) return a.pos < b.pos ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/** A position is good only if something can still be put before and after it. */
export function isPosition(pos: string): boolean {
  // The library looks only at the first characters: anything could follow them, and be sorted wrongly.
  if (pos.length > LIMITS.position || !/^[A-Za-z0-9]+$/.test(pos)) return false;
  try {
    generateKeyBetween(pos, null);
    generateKeyBetween(null, pos);
    return true;
  } catch {
    return false;
  }
}

function renumber(items: readonly Placed[], index: number): Placement {
  const keys = generateNKeysBetween(null, null, items.length + 1);
  return { pos: keys[index]!, moved: items.map(({ id }, n) => ({ id, pos: keys[n < index ? n : n + 1]! })) };
}

/**
 * Finds the position for an item inserted at `index` in a sorted list. To move an item, leave it
 * out of the list. Two people inserting in the same place at once get equal positions: the items
 * that share one are spread out here, the next time something has to go between them.
 */
export function placeAt(items: readonly Placed[], index: number): Placement {
  const at = Math.min(Math.max(0, index), items.length);
  const before = items[at - 1]?.pos ?? null;
  const tied = before === null ? [] : items.slice(at).filter((item) => item.pos === before);
  const after = items[at + tied.length]?.pos ?? null;
  const [pos, ...rest] = generateNKeysBetween(before, after, tied.length + 1);
  if ([pos!, ...rest].some((key) => !isPosition(key))) return renumber(items, at);
  return { pos: pos!, moved: tied.map(({ id }, n) => ({ id, pos: rest[n]! })) };
}
