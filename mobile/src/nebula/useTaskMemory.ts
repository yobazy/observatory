// New task's memory (taskMemory.ts) in the phone's storage: the draft, each
// project's habit, the project last started in and the thread last read.
import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { TaskMemoryStore, type At, type TaskDraft, type TaskMemory } from "./taskMemory";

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

let timer: ReturnType<typeof setTimeout> | null = null;
/** Keep what's typed, a moment after the last key. */
export function keepDraft(draft: TaskDraft | null) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void memory.update((m) => ({ ...m, draft: draft && (draft.task.trim() || draft.branch.trim()) ? draft : null }));
  }, 400);
}

/** Drop a pending draft write (Start just cleared it). */
export function dropDraftWrite() {
  if (timer) clearTimeout(timer);
  timer = null;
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
