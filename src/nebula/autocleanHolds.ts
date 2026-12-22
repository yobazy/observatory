// What this app holds threads and worktrees for that a machine's own clean up
// (S160, src-tauri autoclean/) can't see: pins, flags, reminders, what you've
// typed and not sent, what's queued, leads, notes, and what's open in front of
// you. All of it goes to every machine, whatever's in reach: ids are unique,
// and a list trimmed to what has loaded would drop pins while it loads. Pure,
// and shared with the phone; autocleanNote.ts sends it.

export type HoldWhy = "pinned" | "flagged" | "reminder" | "draft" | "queued" | "lead" | "note" | "open";

export interface Hold {
  agent?: string;
  /** A worktree's folder. */
  path?: string;
  why: HoldWhy;
}

export interface Held {
  /** Pinned threads, by worktree. */
  pinned?: Record<string, string[]>;
  followUps?: Record<string, unknown>;
  /** The flags the app set itself, which don't count. */
  autoFollowUps?: Record<string, unknown>;
  reminders?: string[];
  /** Unsent words, by thread. */
  drafts?: Record<string, string>;
  /** Prompts waiting their turn, by thread. */
  queue?: Record<string, readonly unknown[] | undefined>;
  leads?: string[];
  /** Your notes, by worktree folder. */
  notes?: Record<string, string>;
  /** The thread open in front of you. */
  open?: string | null;
}

export function holdsOf(h: Held): Hold[] {
  const of = (why: HoldWhy, agents: string[]): Hold[] => agents.map((agent) => ({ agent, why }));
  const keys = (r: Record<string, unknown> | undefined) => Object.keys(r ?? {});
  return [
    ...of("pinned", Object.values(h.pinned ?? {}).flat()),
    ...of("flagged", keys(h.followUps).filter((id) => h.followUps![id] && !h.autoFollowUps?.[id])),
    ...of("reminder", h.reminders ?? []),
    ...of("draft", keys(h.drafts).filter((id) => h.drafts![id].trim())),
    ...of("queued", keys(h.queue).filter((id) => h.queue![id]?.length)),
    ...of("lead", h.leads ?? []),
    ...keys(h.notes).filter((p) => h.notes![p].trim()).map((path): Hold => ({ path, why: "note" })),
    ...of("open", h.open ? [h.open] : []),
  ];
}

/** Said again this often even when nothing changed: a machine that lost it
 *  hears it again. */
const AGAIN_MS = 10 * 60_000;
/** While something's open, which a machine only goes by for a few minutes. */
const OPEN_MS = 60_000;
/** After one that didn't arrive: out of reach, or a server from before this. */
const RETRY_MS = 60_000;

export interface Told {
  key: string;
  at: number;
  ok: boolean;
}

/** Whether a machine should be told `key` now, having been told `last`. */
export function shouldTell(last: Told | undefined, key: string, open: boolean, now: number): boolean {
  if (!last) return true;
  const since = now - last.at;
  if (!last.ok) return since >= RETRY_MS;
  return key !== last.key || since >= (open ? OPEN_MS : AGAIN_MS);
}
