import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../src/model/limits';
import { byPosition, placeAt } from '../src/model/positions';
import { archivedCards, archivedColumns, cardsIn, columnsOf } from '../src/model/select';
import { emptyState } from '../src/model/state';
import { BOARD, id, run, sample } from './helpers';

interface Item { readonly id: string; readonly pos: string }

/** Puts a new item in the list the way a client does: its position, plus the corrections. */
function insert(items: readonly Item[], index: number, newId: string): Item[] {
  const { pos, moved } = placeAt(items, index);
  const fixed = new Map(moved.map((m) => [m.id, m.pos]));
  return [...items.map((i) => ({ ...i, pos: fixed.get(i.id) ?? i.pos })), { id: newId, pos }].toSorted(byPosition);
}

describe('placeAt', () => {
  it('moves nothing else when there is room', () => {
    const items = [{ id: 'a', pos: 'a0' }, { id: 'b', pos: 'a1' }];
    for (const index of [0, 1, 2]) {
      expect(placeAt(items, index).moved).toEqual([]);
      expect(insert(items, index, 'n').findIndex((i) => i.id === 'n')).toBe(index);
    }
    expect(insert([], 0, 'n')).toHaveLength(1);
  });
  it('keeps the index within the list', () => {
    expect(insert([{ id: 'a', pos: 'a0' }], 99, 'n').map((i) => i.id)).toEqual(['a', 'n']);
    expect(insert([{ id: 'a', pos: 'a0' }], -1, 'n').map((i) => i.id)).toEqual(['n', 'a']);
  });
  it('lands where asked, with distinct neighbors, whatever the positions', async () => {
    await fc.assert(fc.property(
      fc.array(fc.constantFrom('a0', 'a1', 'a1V', 'a2', 'Zz'), { maxLength: 12 }), fc.nat(12),
      (positions, at) => {
        const items = positions.map((pos, n) => ({ id: `i${String(n).padStart(2, '0')}`, pos })).toSorted(byPosition);
        const index = Math.min(at, items.length);
        const after = insert(items, index, 'new');
        expect(after.filter((i) => i.id !== 'new').map((i) => i.id)).toEqual(items.map((i) => i.id));
        expect(after[index]!.id).toBe('new');
        expect(after.filter((i) => i.pos === after[index]!.pos)).toHaveLength(1);
      },
    ));
  });
  it('never makes a position too long, even inserting always in the same place', () => {
    let items: Item[] = [{ id: 'a', pos: 'a0' }, { id: 'b', pos: 'a1' }];
    for (let n = 0; n < 1500; n += 1) items = insert(items, 1, `n${n}`);
    expect(items.map((i) => i.id).slice(0, 3)).toEqual(['a', 'n1499', 'n1498']);
    expect(Math.max(...items.map((i) => i.pos.length))).toBeLessThanOrEqual(LIMITS.position);
  });
});

describe('selectors', () => {
  it('sort by position, then by ID, and leave out what is archived', () => {
    const state = run(sample(), [
      { t: 'card.add', id: id('b'), col: id('todo'), pos: 'a0', title: 'B' },
      { t: 'card.add', id: id('Z'), col: id('todo'), pos: 'Zz', title: 'Z' },
      { t: 'card.add', id: id('old'), col: id('todo'), pos: 'a0', title: 'Old' },
      { t: 'card.archive', id: id('old') },
    ]);
    expect(columnsOf(state).map((c) => c.name)).toEqual(['To do', 'Done']);
    expect(cardsIn(state, id('todo')).map((c) => c.id)).toEqual([id('Z'), id('b'), id('card')]);
    expect(archivedCards(state).map((c) => c.id)).toEqual([id('old')]);
    expect(archivedColumns(run(state, [{ t: 'col.archive', id: id('done') }])).map((c) => c.id)).toEqual([id('done')]);
    expect(cardsIn(emptyState(BOARD), id('todo'))).toEqual([]);
  });
});
