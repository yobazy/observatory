import { useSyncExternalStore } from "react";
import { readLook, standard, type Look } from "../nebula/fluidLook";

const key = "observatory.fluidLook";
function read(name: string) {
  try {
    return localStorage.getItem(key + name) ?? "";
  } catch {
    return "";
  }
}
function save(name: string, value: string) {
  try {
    localStorage.setItem(key + name, value);
  } catch {
    // This window only.
  }
}
const listeners = new Set<() => void>();
function listen(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const tell = () => listeners.forEach((fn) => fn());
let kept = readLook(read("")) ?? standard;
// 56 was the width before the work was a board, never one you could step to.
if (kept.work === 56) kept = { ...kept, work: standard.work };
let prior = readLook(read(".before"));
const [target, ticket, until] = read(".request").split("\n");
let request = ticket ? { target, ticket, until: Number(until) || 0 } : null;
// Only Keep writes the result. Navigation, including a trip through a
// conversation and back, shares one draft. Relaunch always starts on kept.
let draft: Look | null = null;
let comparing = false;
let editing = false;
export const currentLook = () => (comparing ? kept : draft ?? kept);
export const useLook = () => useSyncExternalStore(listen, currentLook);
export const useRequest = () => useSyncExternalStore(listen, () => request);
export const useEditing = () => useSyncExternalStore(listen, () => editing);
export const useDraft = () => useSyncExternalStore(listen, () => draft);
export const useComparing = () => useSyncExternalStore(listen, () => comparing);
export const usePrior = () => useSyncExternalStore(listen, () => prior);
export function edit(value: boolean) {
  editing = value;
  tell();
}
export function requestTrial(target: string, ticket: string) {
  request = ticket ? { target, ticket, until: Date.now() + 10 * 60_000 } : null;
  save(".request", request ? target + "\n" + ticket + "\n" + request.until : "");
  tell();
}
export function preview(next: Look) {
  draft = next;
  comparing = false;
  tell();
}
export function compare() {
  comparing = !comparing;
  tell();
}
function commit(next: Look) {
  prior = kept;
  kept = next;
  save("", JSON.stringify(kept));
  save(".before", JSON.stringify(prior));
}
export function finish(keep: boolean) {
  if (keep && draft) commit(draft);
  draft = null;
  comparing = false;
  editing = false;
  tell();
}
export function undo() {
  if (draft) finish(false);
  else if (prior) {
    commit(prior);
    tell();
  }
}

export function reviewer() {
  try {
    return localStorage.getItem("observatory.fluidReviewer") ?? "";
  } catch {
    return "";
  }
}
