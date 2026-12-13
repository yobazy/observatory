// A short line at the bottom that goes by itself: "Archived agent-2". S82:
// `sent()` is the green "✓ Sent 1 A · 2 B" a reply leaves for a moment, here
// rather than on the reply box, which gives way to the next one as it goes.
// One may carry an action ("Started agent-3 · Open"), tapped on the toast.
import { useSyncExternalStore } from "react";

export interface ToastAction {
  label: string;
  run(): void;
}

let current: { text: string; id: number; ok?: boolean; action?: ToastAction } | null = null;
let n = 0;
const subs = new Set<() => void>();

/** A reply went: "✓ Sent 2 B · 3 A", briefly. */
export const sent = (what: string) => toast(`✓ ${what}`, 1_400, true);

export function toast(text: string, ms = 2_400, ok?: boolean, action?: ToastAction) {
  const id = ++n;
  current = { text, id, ok, action };
  subs.forEach((f) => f());
  setTimeout(() => {
    if (current?.id !== id) return;
    current = null;
    subs.forEach((f) => f());
  }, ms);
}

/** Put the toast away now (its action was tapped). */
export function dismissToast() {
  if (!current) return;
  current = null;
  subs.forEach((f) => f());
}

export const useToast = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => current,
    () => current,
  );
