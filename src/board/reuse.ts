type Data = Readonly<Record<string, unknown>>;
const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null;

/**
 * `after` with the parts equal to those in `before` replaced by them. The database returns a new
 * copy of everything: this way, what has not changed is still the same object. Plain data only.
 */
export function reuseEqual<T>(before: unknown, after: T): T {
  if (Object.is(before, after)) return after;
  if (!isData(before) || !isData(after) || Array.isArray(before) !== Array.isArray(after)) return after;
  const keys = Object.keys(after);
  const parts = keys.map((key) => (Object.hasOwn(before, key) ? reuseEqual(before[key], after[key]) : after[key]));
  const same = keys.length === Object.keys(before).length && keys.every((key, n) => Object.hasOwn(before, key) && before[key] === parts[n]);
  if (same) return before as T;
  return (Array.isArray(after) ? parts : Object.fromEntries(keys.map((key, n) => [key, parts[n]]))) as T;
}
