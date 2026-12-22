// Each thread as a serve's copy of the lead rules last saw it, over its
// restarts: a thread that finished while the serve was being updated is news
// to its lead when it's back. An app starts from what it finds instead: the
// serve, or another app, told what happened while it was closed.
import type { LeadEvent, Snapshot } from "./lead";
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

/** What happened that a lead hasn't been told yet, by lead: the snapshot has
 *  moved past it, so a serve that's restarted would never see it again. */
const UNTOLD = "observatory.leadUntold";
export function untoldFrom(now = Date.now()): [string, LeadEvent[]][] {
  if (!IS_HAND) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(UNTOLD) ?? "[]") as [string, LeadEvent[]][];
    return raw.map(([id, all]) => [id, all.filter((e) => now - (e.at ?? 0) < KEEP_MS)]);
  } catch {
    return [];
  }
}
export function keepUntold(all: [string, LeadEvent[]][]) {
  if (!IS_HAND) return;
  try {
    localStorage.setItem(UNTOLD, JSON.stringify(all));
  } catch {
    // Without storage they last until it stops.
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
