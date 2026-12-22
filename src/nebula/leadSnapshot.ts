// Each thread as a serve's copy of the lead rules last saw it, over its
// restarts: a thread that finished while the serve was being updated is news
// to its lead when it's back. An app starts from what it finds instead: the
// serve, or another app, told what happened while it was closed.
import type { Snapshot } from "./lead";
import { IS_HAND } from "../web/platform";

const KEY = "observatory.leadSnapshot";
/** Older than this, what happened since is old news. */
const KEEP_MS = 24 * 60 * 60_000;

export function snapshotFrom(now = Date.now()): { at: number; threads: Snapshot } | null {
  if (!IS_HAND) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return raw && typeof raw.at === "number" && raw.threads && typeof raw.threads === "object" && now - raw.at < KEEP_MS ? raw : null;
  } catch {
    return null;
  }
}

export function keepSnapshot(threads: Snapshot, now = Date.now()) {
  if (!IS_HAND) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ at: now, threads }));
  } catch {
    // Without storage it starts from what it finds.
  }
}
