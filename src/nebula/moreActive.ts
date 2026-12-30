// The rest of a project's threads, under the Active group: which ones, and
// whether they're open. ⌥⌘A opens them from anywhere (components/MoreInProject.tsx).
import { useSyncExternalStore } from "react";
import { chattedAt } from "./chats.ts";
import type { Agent } from "./types";

/** `items` with nothing in them marked active or `inside` a workspace that is,
 *  whose row stands for them; the one you last wrote to first: an order that
 *  holds still while they work. */
export function restOf<I extends { lead: Agent; threads: readonly Agent[] }>(items: readonly I[], marks: Record<string, number> = {}, inside: (t: Agent) => boolean = () => false): I[] {
  return items
    .filter((i) => !i.threads.some((t) => marks[t.id] !== undefined || inside(t)))
    .sort((a, b) => chattedAt(b.lead) - chattedAt(a.lead) || (a.lead.id < b.lead.id ? -1 : 1));
}

let open = false;
/** Opened from the keyboard, so its first row takes the keys. */
let byKey = false;
/** What had the keys before that, which gets them back. */
let from: HTMLElement | null = null;
const subs = new Set<() => void>();

function set(to: boolean, key: boolean) {
  if (to && key) from = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  byKey = to && key;
  open = to;
  subs.forEach((f) => f());
  if (to) return;
  // Not if they've gone somewhere else since.
  const at = document.activeElement;
  if (key && from?.isConnected && (!at || at === document.body || at.closest(".more-active"))) from.focus({ preventScroll: true });
  from = null;
}

export const showMore = (to: boolean, key = false) => set(to, key);
export const moreShown = () => open;

/** Whether the list just shown was asked for from the keyboard: once each time. */
export function takeKeys(): boolean {
  const was = byKey;
  byKey = false;
  return was;
}

export const useMoreShown = () =>
  useSyncExternalStore((f) => {
    subs.add(f);
    return () => void subs.delete(f);
  }, moreShown);
