// Which finished threads can be closed without a click: those whose last
// reply said "✅ Safe to close" and that have sat finished a day since, with
// nothing said to them after it. Anything that hints you mean to come back
// (pinned, flagged to follow up, a draft or a queued prompt, open in front of
// you, brought back from the archive) keeps it. Pure, so its tests run under
// Node; autocloseRunner.ts acts on it.
import type { State } from "./store";
import type { Tone } from "./replycard";
import type { Agent } from "./types";
import type { WorkGroup } from "./workItems.ts";

/** What `closable` reads of the app's state. */
export type CloseState = Pick<State, "loaded" | "agents" | "selectedSession" | "queue" | "prefs">;

/** How long a thread sits finished before it's closed on its own. */
export const CLOSE_AFTER_MS = 24 * 60 * 60 * 1000;

/** A thread's latest turn, as far as closing goes: the verdict its reply
 *  ended on, and when that reply landed (Unix seconds). */
export interface Reading {
  tone: Tone | null;
  last: number;
}

/** What else a sweep goes by. */
export interface CloseOptions {
  /** How long a thread sits finished first; a day unless given. */
  after?: number;
  /** Whether the thread has an unsent draft in the Read view. */
  hasDraft?: (id: string) => boolean;
  /** The `status_changed_at` each thread had when it was last closed this
   *  way: one back from the archive at that same rest was brought back on
   *  purpose, so it stays until it works again. */
  closedAt?: Record<string, number>;
  /** Project leads' threads (lead.ts): a project's chat, never closed. */
  leads?: Set<string>;
  /** Which threads are one piece of work (workItems.ts, S161): they close
   *  together, once none of them is kept. */
  groups?: ReadonlyMap<string, WorkGroup>;
  /** Whether its last reply waits on you to decide something; null when
   *  that hasn't been read. */
  asks?: (a: Agent) => boolean | null;
}

/** Whether a thread is the kind whose log the app reads, at rest long
 *  enough, and not kept for any reason the verdict can't see. The cheap
 *  part, checked before any log is read. */
export function mayClose(s: CloseState, a: Agent, now: number, o: CloseOptions = {}): boolean {
  if (a.archived || a.status !== "finished" || !a.session_id) return false;
  if (a.kind !== "claude" && a.kind !== "codex") return false;
  if (o.leads?.has(a.id)) return false;
  if (now - a.status_changed_at < (o.after ?? CLOSE_AFTER_MS)) return false;
  if (o.closedAt?.[a.id] === a.status_changed_at) return false;
  const sel = s.selectedSession;
  if (sel && "Agent" in sel && sel.Agent === a.id) return false;
  if (s.prefs.pinnedTasks?.[a.worktree_id]?.includes(a.id)) return false;
  // A flag you set yourself; the app's own (autoFollowUps) don't count.
  if (s.prefs.followUps?.[a.id] && !s.prefs.autoFollowUps?.[a.id]) return false;
  if (s.queue[a.id]?.length) return false;
  if (o.hasDraft?.(a.id)) return false;
  return true;
}

/** Threads to read the latest turn of, before deciding. */
export function candidates(s: CloseState, now: number, o: CloseOptions = {}): Agent[] {
  if (!s.loaded || s.prefs.autoCloseSafe === false) return [];
  return Object.values(s.agents).filter((a) => mayClose(s, a, now, o));
}

/** Whether a read turn lets the thread go: it ended on ✅, and no prompt
 *  went in after that reply. */
export function readingAllows(a: Agent, r: Reading | null | undefined): boolean {
  if (!r || r.tone !== "done") return false;
  // The log keeps whole seconds; a prompt in that same second is the turn's own.
  const replied = (r.last + 1) * 1000;
  return !a.recent_prompts.some((p) => p.submitted_at > replied);
}

/** The threads to close now, given what each one's latest turn said. */
export function closable(
  s: CloseState,
  now: number,
  readings: (a: Agent) => Reading | null | undefined,
  o: CloseOptions = {},
): string[] {
  const ids = new Set(
    candidates(s, now, o)
      .filter((a) => readingAllows(a, readings(a)))
      .map((a) => a.id),
  );
  const out: string[] = [];
  for (const g of new Set([...ids].map((id) => o.groups?.get(id) ?? id))) {
    if (typeof g === "string") {
      out.push(g);
      continue;
    }
    const builder = g.builder ? s.agents[g.builder] : undefined;
    const reviews = openReviews(s, g);
    // With its builder gone or put away, each review goes by itself.
    if (!builder || builder.archived) out.push(...reviews.filter((r) => ids.has(r.id)).map((r) => r.id));
    else if (ids.has(builder.id) && reviews.every((r) => ids.has(r.id) || goesWith(s, r, now, readings(r), o))) out.push(builder.id, ...reviews.map((r) => r.id));
  }
  return out;
}

const openReviews = (s: CloseState, g: WorkGroup): Agent[] => g.reviewers.map((id) => s.agents[id]).filter((a) => a && !a.archived);

/** Whether a review can go with its builder: at rest and not kept, and either
 *  it said it's safe to close, or you've read it and it left nothing open. */
function goesWith(s: CloseState, a: Agent, now: number, r: Reading | null | undefined, o: CloseOptions): boolean {
  if (!mayClose(s, a, now, { ...o, after: 0 })) return false;
  return readingAllows(a, r) || (!a.unseen && !!r && r.tone === null && o.asks?.(a) === false);
}

/** Every thread whose latest turn a sweep reads first: the candidates, and
 *  the reviews of their work. */
export function toRead(s: CloseState, now: number, o: CloseOptions = {}): Agent[] {
  const all = candidates(s, now, o);
  const more = all.flatMap((a) => {
    const g = o.groups?.get(a.id);
    return g?.builder === a.id ? openReviews(s, g).filter((r) => r.status === "finished" && r.session_id) : [];
  });
  return [...new Set([...all, ...more])];
}
