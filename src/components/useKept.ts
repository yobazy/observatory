// State that outlives its component, for words half written: looking at
// another thread unmounts the box they're in, and coming back finds them.
// Kept while the app runs, by `key`.
import { useState } from "react";

const store = new Map<string, unknown>();

export const forgetKept = (key: string) => void store.delete(key);

export function useKept<T>(key: string, initial: T): [T, (next: T | ((was: T) => T)) => void] {
  const now = () => (store.has(key) ? (store.get(key) as T) : initial);
  const [v, setV] = useState(now);
  return [
    v,
    // Worked out from what's kept, not from this render: a send that ends
    // after you've left still clears its words.
    (next) => {
      const to = typeof next === "function" ? (next as (was: T) => T)(now()) : next;
      store.set(key, to);
      setV(() => to);
    },
  ];
}
