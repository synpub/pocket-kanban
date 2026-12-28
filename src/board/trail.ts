/** The cards opened one from another, as the pages of a browser: `at` is the one in front. */
export interface Trail {
  readonly cards: readonly string[];
  readonly at: number;
}

const KEPT = 50;

export const startTrail = (card: string): Trail => ({ cards: [card], at: 0 });
export const cardOfTrail = ({ cards, at }: Trail): string => cards[at]!;

/** Those that could be found going forward are lost, as in a browser. */
export function goOn({ cards, at }: Trail, card: string): Trail {
  const next = [...cards.slice(0, at + 1), card].slice(-KEPT);
  return { cards: next, at: next.length - 1 };
}

/** The nearest one that can still be opened, going back (-1) or forward (1). Null if there is none. */
export function stepOn(trail: Trail, by: -1 | 1, isThere: (card: string) => boolean): Trail | null {
  const { cards } = trail;
  for (let at = trail.at + by; at >= 0 && at < cards.length; at += by) {
    // Between two visits to the same card there may have been one that is now gone.
    if (cards[at] !== cardOfTrail(trail) && isThere(cards[at]!)) return { cards, at };
  }
  return null;
}
