// Whose news a thread's is (S194). What a thread started by another agent or
// a lead finishes with goes to the thread that started it, its parent, and
// isn't yours to read: no row, unread mark, count, badge or push. It's yours
// after all when only you can act (a prompt, a question in its reply), when
// it failed and its parent didn't pick that up, when its parent is gone, and
// when you started it or wrote to it. The one rule for the desktop, the
// phone and the pushes of `observatory serve` (iconCount.ts); who started a
// thread is each machine's to say (origins.rs). Pure, so its tests run
// under Node.
import type { Agent } from "./types";
import { after, isReview, onlyAnswers, toldSince, wroteTo, type WorkThread } from "./workItems.ts";

/** What a machine knows of a thread's start (origins.rs). */
export interface Origin {
  /** The thread that started it. */
  by: string | null;
  /** An app started it, as far as that machine knows for you. */
  app: boolean;
  /** You wrote to it since. */
  wrote: boolean;
  /** When another agent or the app last told it something (ms), kept once
   *  that's gone from its prompts. */
  told?: number;
}
export type Origins = Readonly<Record<string, Origin>>;

/** `thread_origins`' answer, or {} for anything else (an older server). */
export function readOrigins(raw: unknown): Origins {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, Partial<Origin> | null>).flatMap(([id, o]) =>
      o && typeof o === "object" ? [[id, { by: typeof o.by === "string" ? o.by : null, app: o.app === true, wrote: o.wrote === true, ...(typeof o.told === "number" && o.told > 0 ? { told: o.told } : {}) }]] : [],
    ),
  );
}

/** What several machines say, together: a lead's may know who started a
 *  thread on another. */
export function joined(all: readonly Origins[]): Origins {
  if (all.length < 2) return all[0] ?? {};
  const out: Record<string, Origin> = {};
  for (const one of all)
    for (const [id, o] of Object.entries(one)) {
      const had = out[id];
      out[id] = had ? { by: had.by ?? o.by, app: had.app || o.app, wrote: had.wrote || o.wrote, told: Math.max(had.told ?? 0, o.told ?? 0) } : o;
    }
  return out;
}

/** A prompt's words as sent to its machine: enough to tell whose it is. */
const WORDS = 120;
/** Which threads to ask their machine about: those that moved since. */
export class OriginsToAsk {
  private asked = new Map<string, string>();
  due(agents: readonly Agent[]): { id: string; prompts: [number, string][] }[] {
    const here = new Set(agents.map((a) => a.id));
    for (const id of this.asked.keys()) if (!here.has(id)) this.asked.delete(id);
    return agents.flatMap((a) => {
      const sig = `${a.status_changed_at} ${a.recent_prompts.length} ${a.recent_prompts.at(-1)?.submitted_at}`;
      if (a.archived || this.asked.get(a.id) === sig) return [];
      this.asked.set(a.id, sig);
      return [{ id: a.id, prompts: a.recent_prompts.map((p): [number, string] => [p.submitted_at, p.text.slice(0, WORDS)]) }];
    });
  }
  /** It didn't answer: ask again. */
  again() {
    this.asked.clear();
  }
}

type Turn = Pick<Agent, "id" | "status" | "status_changed_at" | "unseen">;
/** When each thread's turn began, for those whose last reply you had read by
 *  then: with that read, a turn that only answers another agent has nothing
 *  new for you. One that began before the app was looking isn't known. */
export class TurnsBegan {
  private was = new Map<string, { finished: boolean; at: number; unseen: boolean }>();
  readonly read = new Map<string, number>();
  /** Take in the threads as they are, and whose news was another agent's
   *  until now. */
  look(agents: readonly Turn[], given: Given) {
    for (const a of agents) {
      const w = this.was.get(a.id);
      if (w?.finished && w.at !== a.status_changed_at) {
        if (!w.unseen || given.has(a.id)) this.read.set(a.id, a.status_changed_at);
        else this.read.delete(a.id);
      }
      if (!w || w.at !== a.status_changed_at || w.unseen !== a.unseen) this.was.set(a.id, { finished: a.status === "finished", at: a.status_changed_at, unseen: a.unseen });
    }
  }
}

/** What of it went to another agent: a review, other work, or what one of
 *  your threads answered it. */
export type Gave = "review" | "work" | "answer";
export type Given = ReadonlyMap<string, Gave>;
export const NOTHING_GIVEN: Given = new Map();

export interface ParentFacts {
  worktrees: Readonly<Record<string, { is_main: boolean } | undefined>>;
  origins: Origins;
  /** What an app's own record says of who started one (lineage.ts), and
   *  whether you made it yours. */
  record?: (id: string) => { by: string | null; yours: boolean } | null;
  /** Its last reply asks you to decide something. */
  asks?: (id: string) => boolean;
  /** When it was seen stopped at its prompt mid-turn, though it shows as
   *  finished: its own status is from that turn's start. */
  stalled?: (id: string) => number | undefined;
  /** When its turn began, had you read its last reply (TurnsBegan). */
  began?: (id: string) => number | undefined;
  now: number;
}

/** How long a parent has to pick up a failure: an idle one, and one that has
 *  been at work since before it. It did once it was told something after it
 *  (toldSince); a turn that only ended, or a message of yours, doesn't say so. */
export const FAILED_MS = 10 * 60_000;
export const FAILED_BUSY_MS = 60 * 60_000;

/** The threads whose news went to another agent, and when the next failure
 *  among them becomes yours if its parent doesn't stir (null: none will). */
export function givenToParents(threads: readonly WorkThread[], f: ParentFacts): { given: Given; next: number | null } {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const given = new Map<string, Gave>();
  let next: number | null = null;
  /** Of those at the work on a review's branch before it, the last to stir. */
  const worker = (r: WorkThread) =>
    f.worktrees[r.worktree_id]?.is_main === false
      ? (threads
          .filter((t) => t.worktree_id === r.worktree_id && t.id !== r.id && !t.archived && t.status !== "terminated" && !isReview(t) && after(r, t))
          .sort((a, b) => b.status_changed_at - a.status_changed_at)[0] ?? null)
      : null;
  for (const t of threads) {
    if (t.archived || (t.status !== "finished" && t.status !== "terminated")) continue;
    const failedAt = t.status === "terminated" ? t.status_changed_at : f.stalled?.(t.id);
    const failed = failedAt !== undefined;
    const asks = t.status === "finished" && !!f.asks?.(t.id);
    const began = f.began?.(t.id);
    if (!failed && !asks && began !== undefined && onlyAnswers(t, began)) {
      given.set(t.id, "answer");
      continue;
    }
    const known = f.origins[t.id];
    // One known only for what it was told says nothing of its start.
    const said = known && (known.by || known.app || known.wrote) ? known : undefined;
    const kept = f.record?.(t.id);
    const by = said?.by ?? kept?.by ?? null;
    if (kept?.yours || said?.wrote || (said?.app && !by) || wroteTo(t) && !said) continue;
    const review = isReview(t);
    // Nothing on record: a review is of the work beside it, where an app's
    // record would say you started it.
    const parent = by ? byId.get(by) : review && f.record ? worker(t) : null;
    if (!parent || parent === t || parent.archived || parent.status === "terminated") continue;
    // What a review asks is for the work it's of.
    if (asks && !review) continue;
    if (failed && !toldSince(parent, failedAt) && (f.origins[parent.id]?.told ?? 0) <= failedAt) {
      const busy = (parent.status === "running" || parent.status === "needs_feedback") && parent.status_changed_at <= failedAt;
      const until = failedAt + (busy ? FAILED_BUSY_MS : FAILED_MS);
      if (f.now >= until) continue;
      if (next === null || until < next) next = until;
    }
    given.set(t.id, review ? "review" : "work");
  }
  return { given, next };
}

/** A thread with nothing in it for you to read once its news went to another agent. */
export const asShown = <T extends { id: string; unseen: boolean }>(t: T, given: Given | undefined): T => (t.unseen && given?.has(t.id) ? { ...t, unseen: false } : t);

/** A machine's threads as its lists show them: with nothing to read in those
 *  whose news went to another agent. */
export function shownThreads<T extends { id: string; unseen: boolean }>(agents: Readonly<Record<string, T>>, given: Given): Readonly<Record<string, T>> {
  const hush = [...given.keys()].filter((id) => agents[id]?.unseen);
  return hush.length ? { ...agents, ...Object.fromEntries(hush.map((id) => [id, { ...agents[id], unseen: false }])) } : agents;
}
