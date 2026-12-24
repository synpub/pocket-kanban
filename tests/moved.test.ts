import { describe, expect, it } from 'vitest';
import { movedCards, type Layout } from '../src/ui/moved';

const layout = (...columns: readonly string[]): Layout => columns.map((cards, n) => ({ id: `col${n}`, cards: [...cards] }));
const moved = (before: Layout, after: Layout, preferred: string | null = null): string => [...movedCards(before, after, preferred)].sort().join('');

describe('movedCards', () => {
  it.each([
    ['up', 'abcd', 'dabc', 'd'], ['down', 'abcd', 'bcda', 'a'], ['in the middle', 'abcde', 'acdbe', 'b'], ['nowhere', 'abc', 'abc', ''],
    ['not when one is added', 'abc', 'abxc', ''], ['not when one is removed', 'abc', 'ac', ''], ['while another is added', 'abcd', 'dabxc', 'd'],
  ])('finds the card moved %s', (_, before, after, expected) => expect(moved(layout(before), layout(after))).toBe(expected));

  it('cannot tell which of two neighbours moved, unless it is told', () => {
    expect(moved(layout('abc'), layout('acb'), 'b')).toBe('b');
    expect(moved(layout('abc'), layout('acb'), 'c')).toBe('c');
    expect(moved(layout('abc'), layout('acb'), 'a')).toHaveLength(1);
  });

  it('finds those that changed column, and no others', () => {
    expect(moved(layout('abc', 'xy'), layout('ac', 'xby'))).toBe('b');
    expect(moved(layout('ab', 'x'), layout('', 'xba'))).toBe('ab');
    expect(moved(layout('ab'), [{ id: 'new', cards: ['a'] }, { id: 'col0', cards: ['b'] }])).toBe('a');
  });

  it('gives up when a whole column was sorted again', () => expect(moved(layout('abcd'), layout('dcba'))).toBe(''));
});
