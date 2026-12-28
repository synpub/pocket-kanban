import { describe, expect, it } from 'vitest';
import { cardOfTrail, goOn, startTrail, stepOn, type Trail } from '../src/board/trail';

const through = (first: string, ...others: readonly string[]): Trail => others.reduce(goOn, startTrail(first));
const all = (): boolean => true;
const step = (trail: Trail, by: -1 | 1, isThere: (card: string) => boolean = all): string | null => {
  const to = stepOn(trail, by, isThere);
  return to && cardOfTrail(to);
};

describe('the cards already seen', () => {
  it('can be gone through in both directions', () => {
    const trail = through('a', 'b', 'c');
    expect([cardOfTrail(trail), step(trail, -1), step(trail, 1)]).toEqual(['c', 'b', null]);
    const back = stepOn(stepOn(trail, -1, all)!, -1, all)!;
    expect([cardOfTrail(back), step(back, -1), step(back, 1)]).toEqual(['a', null, 'b']);
  });
  it('lose what came after, when another way is taken', () => {
    const trail = goOn(stepOn(through('a', 'b', 'c'), -1, all)!, 'd');
    expect(trail).toEqual({ cards: ['a', 'b', 'd'], at: 2 });
  });
  it('skip those that are gone, and never lead to the one in front', () => {
    const trail = through('a', 'b', 'a');
    expect(step(trail, -1)).toBe('b');
    expect(step(trail, -1, (card) => card !== 'b')).toBeNull();
    expect(step(through('a', 'b', 'c'), -1, (card) => card !== 'b')).toBe('a');
  });
  it('are kept up to a limit', () => {
    const trail = through('first', ...Array.from({ length: 60 }, (_, n) => String(n)));
    expect([trail.cards.length, trail.cards[0], cardOfTrail(trail)]).toEqual([50, '10', '59']);
  });
});
