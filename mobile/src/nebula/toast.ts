// A short line at the bottom that goes by itself: "Archived agent-2". S82:
// `sent()` is the green "✓ Sent 1 A · 2 B" a reply leaves for a moment, here
// rather than on the reply box, which gives way to the next one as it goes.
import { useSyncExternalStore } from "react";

let current: { text: string; id: number; ok?: boolean } | null = null;
let n = 0;
const subs = new Set<() => void>();

/** A reply went: "✓ Sent 2 B · 3 A", briefly. */
export const sent = (what: string) => toast(`✓ ${what}`, 1_400, true);

export function toast(text: string, ms = 2_400, ok?: boolean) {
  const id = ++n;
  current = { text, id, ok };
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
