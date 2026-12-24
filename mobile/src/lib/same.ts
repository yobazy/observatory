// Keeping what hasn't changed the very same object. Every event from a
// machine works the lists out afresh, and a memoised row can only skip its
// render when what it's handed is what it had. These compare the plain data
// the lists are made of (by value, a shared part by its identity first) and
// hand back the old object where the two say the same. Pure, so its tests
// run under Node.

/** The deepest it looks: past it two different objects count as changed. */
const DEEP = 6;

/** Whether `a` and `b` say the same: plain objects, arrays and values. */
export function same(a: unknown, b: unknown, deep = DEEP): boolean {
  if (Object.is(a, b)) return true;
  if (deep <= 0 || typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i], deep - 1));
  if (Array.isArray(b) || Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => k in y && same(x[k], y[k], deep - 1));
}

/** `now`, or `was` when it says the same. */
export const keep = <T>(was: T | undefined, now: T): T => (was !== undefined && same(was, now) ? was : now);

/** `now` with each element that says what it did before (by `key`) kept as
 *  it was, and the whole list too when all of them do. */
export function keepEach<T>(was: readonly T[], now: readonly T[], key: (x: T) => string): readonly T[] {
  const had = new Map(was.map((x) => [key(x), x]));
  const out = now.map((x) => keep(had.get(key(x)), x));
  return out.length === was.length && out.every((x, i) => x === was[i]) ? was : out;
}

/** The same for a record's values. */
export function keepValues<T>(was: Readonly<Record<string, T>>, now: Readonly<Record<string, T>>): Readonly<Record<string, T>> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(now)) out[k] = keep(was[k], v);
  const keys = Object.keys(out);
  return keys.length === Object.keys(was).length && keys.every((k) => out[k] === was[k]) ? was : out;
}

/** A memo's test for rows handed small plain data made afresh each time:
 *  each prop by value. */
export const sameProps = (a: object, b: object): boolean => {
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => k in y && same(x[k], y[k]));
};
