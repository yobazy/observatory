// Keeping each project's main branch up to date (S87). The machine does it
// (src-tauri sync/: `sync_status`, `sync_project`, the `observatory://sync`
// event); this is the pure part: a project's hover line ("main synced 4 min
// ago"), the sidebar's ↓N for a project it skipped, with why, and which menu
// items it offers. Kept free of the app so its tests run under plain Node.

/** How a project's last sync went (sync/store.rs `Last`). */
export interface SyncLast {
  branch: string | null;
  /** "synced" (moved), "current" (nothing to move) or "skipped". */
  state: string;
  /** Why it was skipped (sync/check.rs `Refusal`'s code), and in words. */
  code: string | null;
  reason: string | null;
  behind: number;
  ahead: number;
  /** When it was last tried, and last in step with origin, ms. */
  triedAt: number;
  syncedAt: number | null;
}

export type SyncMode = "default" | "on" | "off";

export interface SyncStatus {
  repo: string;
  mode: SyncMode;
  /** Synced on its own: its mode, else the machine's switch. */
  enabled: boolean;
  last: SyncLast | null;
}

export interface SyncView {
  on: boolean;
  repos: SyncStatus[];
}

export const SYNC_EVENT = "observatory://sync";

/** Skips that aren't worth a mark on the row: a repo with no origin is
 *  local on purpose, and a fetch that failed is the network (offline, a
 *  sign-in), said on hover and tried again on the next tick. */
const QUIET = new Set(["no-origin", "fetch"]);

/** "4 min ago", "just now", "3 h ago", "2 days ago". */
export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

/** A count for a mark: past 99 the exact number says no more, and is on hover. */
export const capped = (n: number) => (n > 99 ? "99+" : String(n));

/** The project's hover line, or null when it has never been synced. */
export function syncLine(s: SyncStatus | null | undefined, now: number): string | null {
  const last = s?.last;
  if (!s || !last || last.code === "no-origin") return null;
  const branch = last.branch ?? "main";
  const off = s.enabled ? "" : " (not kept up to date)";
  if (last.state !== "skipped") return last.syncedAt ? `${branch} synced ${ago(last.syncedAt, now)}${off}` : null;
  const when = last.syncedAt ? `, last synced ${ago(last.syncedAt, now)}` : "";
  // The row's mark stops at 99+, and gives way to the row's buttons on hover.
  const far = last.behind > 99 ? `, ${last.behind} commits behind origin` : "";
  return `${branch} not synced${far}${when}: ${last.reason ?? "skipped"}${off}`;
}

/** The sidebar's mark for a project its last sync skipped: "↓3", or "↓"
 *  when how far behind isn't known. Null when there's nothing to say. */
export function syncMark(s: SyncStatus | null | undefined): { text: string; title: string } | null {
  const last = s?.last;
  if (!last || last.state !== "skipped" || !last.code || QUIET.has(last.code)) return null;
  const branch = last.branch ?? "main";
  const behind = last.behind > 0 ? `${last.behind} ${last.behind === 1 ? "commit" : "commits"} behind origin` : "not synced with origin";
  return {
    text: last.behind > 0 ? `↓${capped(last.behind)}` : "↓",
    title: `${branch} is ${behind}: ${last.reason ?? "skipped"}\nRight-click for Sync now.`,
  };
}

/** What a project's menu offers about its sync. */
export function syncActions(s: SyncStatus | null | undefined): { syncNow: boolean; stop: boolean; resume: boolean; moveCommits: boolean } {
  const last = s?.last;
  const skipped = last?.state === "skipped" && !!last.code && last.code !== "no-origin";
  return {
    syncNow: skipped,
    stop: skipped && !!s?.enabled,
    resume: !!s && s.mode === "off",
    moveCommits: skipped && last?.code === "diverged",
  };
}

/** One project's status into the map, by repo. */
export function withSync(all: Record<string, SyncStatus>, s: SyncStatus): Record<string, SyncStatus> {
  return { ...all, [s.repo]: s };
}
