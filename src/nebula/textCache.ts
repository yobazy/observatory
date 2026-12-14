// What a pure function made of a text, kept so it runs once per text: the
// Read view asks for a reply's card, a step's diff and a reply's HTML on
// every render and every poll, and the text behind them rarely changes.
// Pure, so its tests run under Node.

/** `fn`, remembering its result for the `max` texts used most recently.
 *  Callers share what it returns, so they mustn't change it. */
export function textCache<T>(fn: (text: string) => T, max = 1000): (text: string) => T {
  const kept = new Map<string, T>();
  return (text) => {
    if (kept.has(text)) {
      const got = kept.get(text) as T;
      // Most recently used last, so the first is the one to let go.
      kept.delete(text);
      kept.set(text, got);
      return got;
    }
    const got = fn(text);
    kept.set(text, got);
    if (kept.size > max) kept.delete(kept.keys().next().value as string);
    return got;
  };
}
