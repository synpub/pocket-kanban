/** Those of what is inside, which is never changed: a board that changes is made of new objects only where it is different. */
const known = new WeakMap<object, number>();

/** As long as `JSON.stringify(value)`, without writing again what has not changed since the last time. */
export function jsonLength(value: unknown): number {
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)?.length ?? 0;
  const before = known.get(value);
  if (before !== undefined) return before;
  const inside = Array.isArray(value)
    ? value.map((item) => jsonLength(item) || 'null'.length)
    : Object.entries(value).flatMap(([name, item]) => (item === undefined ? [] : [JSON.stringify(name).length + 1 + jsonLength(item)]));
  // The two brackets, and the commas.
  const length = 2 + Math.max(0, inside.length - 1) + inside.reduce<number>((sum, each) => sum + each, 0);
  known.set(value, length);
  return length;
}
