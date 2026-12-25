// What you've picked but not sent, kept by thread and session as a draft's
// words are (drafts.ts): over a look elsewhere, and a restart.
import { onOtherWindow } from "./ownStorage.ts";

const MOST = 40;

export function keptPicks<T>(key: string, empty: (x: T) => boolean) {
  let all: Map<string, T> | null = null;
  const load = (): Map<string, T> => {
    if (all) return all;
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      all = new Map(Array.isArray(raw) ? (raw as [string, T][]).filter((x) => Array.isArray(x) && typeof x[0] === "string" && !!x[1] && typeof x[1] === "object") : []);
    } catch {
      all = new Map();
    }
    return all;
  };
  onOtherWindow(key, () => (all = null));
  return {
    all: (): [string, T][] => [...load()].slice(-MOST),
    get: (thread: string): T | undefined => load().get(thread),
    set(thread: string, x: T) {
      const m = load();
      if (empty(x) && !m.has(thread)) return;
      m.delete(thread);
      if (!empty(x)) m.set(thread, x);
      try {
        localStorage.setItem(key, JSON.stringify([...m].slice(-MOST)));
      } catch {
        // Kept while the app runs.
      }
    },
  };
}
