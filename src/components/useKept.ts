// State that outlives its component, for words half written: looking at
// another thread unmounts the box they're in, and coming back finds them.
// Kept while the app runs, by `key`.
import { useEffect, useState } from "react";

const store = new Map<string, unknown>();
/** Who shows each key now, told when it changes from elsewhere: an Undo
 *  pressed after leaving the page and coming back is the old page's. */
const shown = new Map<string, Set<() => void>>();

/** Set what `key` holds from outside what shows it. */
export function keep(key: string, to: unknown) {
  store.set(key, to);
  for (const read of shown.get(key) ?? []) read();
}

/** What `key` holds now. */
export const kept = (key: string): unknown => store.get(key);

export const forgetKept = (key: string) => void store.delete(key);

export function useKept<T>(key: string, initial: T): [T, (next: T | ((was: T) => T)) => void] {
  const now = () => (store.has(key) ? (store.get(key) as T) : initial);
  const [v, setV] = useState(now);
  useEffect(() => {
    const read = () => setV(() => store.get(key) as T);
    const all = shown.get(key) ?? new Set();
    shown.set(key, all.add(read));
    return () => {
      all.delete(read);
      if (!all.size && shown.get(key) === all) shown.delete(key);
    };
  }, [key]);
  return [
    v,
    // Worked out from what's kept, not from this render: a send that ends
    // after you've left still clears its words.
    (next) => {
      const to = typeof next === "function" ? (next as (was: T) => T)(now()) : next;
      store.set(key, to);
      setV(() => to);
      for (const read of shown.get(key) ?? []) read();
    },
  ];
}
