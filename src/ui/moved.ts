/** The IDs on the screen, in order. */
export type Layout = readonly { readonly id: string; readonly cards: readonly string[] }[];

/** The card that was moved within a column. Two neighbours that swap could be either: `preferred`, if it is one of them. */
function movedWithin(before: readonly string[], after: readonly string[], preferred: string | null): string | undefined {
  const [then, now] = [new Set(before), new Set(after)];
  const old = before.filter((id) => now.has(id));
  const next = after.filter((id) => then.has(id));
  const start = old.findIndex((id, n) => id !== next[n]);
  if (start < 0) return undefined;
  const end = old.findLastIndex((id, n) => id !== next[n]);
  // It went up, or down, and all those it passed are still in the same order.
  const without = (list: readonly string[], id: string): string => list.slice(start, end + 1).filter((other) => other !== id).join();
  const possible = [old[end]!, old[start]!].filter((id) => without(old, id) === without(next, id));
  return possible.find((id) => id === preferred) ?? possible[0];
}

/** The cards that changed place, apart from those that only made room for them. */
export function movedCards(before: Layout, after: Layout, preferred: string | null): ReadonlySet<string> {
  const columnOf = new Map(before.flatMap(({ id, cards }) => cards.map((card) => [card, id] as const)));
  const cardsOf = new Map(before.map(({ id, cards }) => [id, cards]));
  return new Set(after.flatMap(({ id, cards }) => {
    const across = cards.filter((card) => columnOf.has(card) && columnOf.get(card) !== id);
    const old = cardsOf.get(id);
    const within = old && old !== cards ? movedWithin(old, cards, preferred) : undefined;
    return within === undefined ? across : [...across, within];
  }));
}
