// Files each thread showed with `nebula open` (the FilesOpened event, S81),
// by machine and thread (`hostId/agentId`), newest first, kept while the app
// runs: the thread's strip of recent files has them, and the reader says so
// when one comes in. Free of React Native, so hostClient.ts can feed it.
import { useSyncExternalStore } from "react";
import type { Shown } from "./previewFiles";

const KEEP = 20;
const shown = new Map<string, Shown[]>();
const subs = new Set<() => void>();
const NONE: Shown[] = [];

/** `paths` were opened by `agentId` on `hostId`, at `at` (ms). */
export function noteShown(hostId: string, agentId: string, paths: string[], at = Date.now()) {
  const key = `${hostId}/${agentId}`;
  const fresh = paths.map((path) => ({ path, at }));
  shown.set(key, [...fresh, ...(shown.get(key) ?? []).filter((s) => !paths.includes(s.path))].slice(0, KEEP));
  subs.forEach((f) => f());
}

export const shownBy = (key: string) => shown.get(key) ?? NONE;

export const useShown = (key: string) =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => shownBy(key),
    () => shownBy(key),
  );
