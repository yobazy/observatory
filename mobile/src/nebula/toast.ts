// A short line at the bottom that goes by itself: "Archived agent-2".
import { useSyncExternalStore } from "react";

let current: { text: string; id: number } | null = null;
let n = 0;
const subs = new Set<() => void>();

export function toast(text: string, ms = 2_400) {
  const id = ++n;
  current = { text, id };
  subs.forEach((f) => f());
  setTimeout(() => {
    if (current?.id !== id) return;
    current = null;
    subs.forEach((f) => f());
  }, ms);
}

export const useToast = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => current,
    () => current,
  );
