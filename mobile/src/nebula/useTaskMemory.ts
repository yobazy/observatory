// New task's memory (taskMemory.ts) in the phone's storage: each project's
// draft and habit, the project last started in and the thread last read.
import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { habitKey, putDraft, TaskMemoryStore, type At, type DraftText, type TaskMemory } from "./taskMemory";

const memory = new TaskMemoryStore(AsyncStorage);
void memory.load();

/** The memory, and whether the stored copy has been read yet. */
export function useTaskMemory(): { memory: TaskMemory; loaded: boolean } {
  const m = useSyncExternalStore(
    (f) => memory.subscribe(f),
    () => memory.current,
    () => memory.current,
  );
  return { memory: m, loaded: memory.ready };
}

export const loadTaskMemory = () => memory.load();
export const taskMemory = () => memory.current;
export const updateTaskMemory = (f: (m: TaskMemory) => TaskMemory) => memory.update(f);

type Put = { to: At; draft: DraftText | null; clear: At[] };
let pending: Put | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const write = (p: Put) => void memory.update((m) => putDraft(m, p.to, p.draft, p.clear, Date.now()));

/** Keep what's typed for `to`, a moment after the last key (none: its
 *  draft goes). `clear`: the places whose draft it replaces. A write still
 *  waiting for another place goes first, so switching projects loses
 *  nothing. */
export function keepDraft(to: At, draft: DraftText | null, clear: At[] = []) {
  if (timer) clearTimeout(timer);
  if (pending && habitKey(pending.to) !== habitKey(to)) write(pending);
  pending = { to, draft, clear };
  timer = setTimeout(() => {
    timer = null;
    const p = pending;
    pending = null;
    if (p) write(p);
  }, 400);
}

/** Write a waiting draft now (Start: so what it clears, if it starts, is
 *  the last of it, and what it keeps, if it fails, is all of it). */
export function flushDraft() {
  if (timer) clearTimeout(timer);
  timer = null;
  const p = pending;
  pending = null;
  if (p) write(p);
}

/** The thread on screen, so New task opens on its project next. */
export function useReadIn(at: At | null) {
  const key = at ? `${at.hostId}\n${at.projectId}` : "";
  useEffect(() => {
    if (!at) return;
    const t = Date.now();
    const cur = memory.current.read;
    if (cur && cur.hostId === at.hostId && cur.projectId === at.projectId && t - cur.t < 60_000) return;
    void memory.update((m) => ({ ...m, read: { ...at, t } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
