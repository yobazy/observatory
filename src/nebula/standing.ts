// What a thread's label says over its status when that alone would mislead: a
// finished turn whose question still waits in Decisions needs you, and one
// stopped at a usage limit isn't done. The one rule for the Mac
// (standingNow.ts) and the phone (threadState.ts), told only by what
// Decisions lists (waiting.ts) and the limit bar goes by (limitCard.ts),
// never by a reply's words. Pure, so its tests run under Node.
import { limitStop, resetOf, stopOf } from "./limitCard.ts";
import type { AutoContinue, ThreadHealth } from "./sessionHealth.ts";
import type { Agent, AgentStatus } from "./types.ts";

/** `needs`: only you can move it on. `limit`: its usage limit still stands. */
export type Standing = "needs" | "limit";

export const STANDING_WORD: Record<Standing, string> = { needs: "Needs you", limit: "Limit reached" };

/** A thread's stop at a usage limit, as the limit bar knows it. */
export interface Stop {
  text: string;
  /** When it stopped, ms. */
  at: number;
  /** Its line was read off the screen: `at` is when the app first saw it. */
  onScreen?: boolean;
  /** The machine's own continue, whatever became of it. */
  auto?: AutoContinue | null;
  /** You queued a "continue" for the reset. */
  queued?: boolean;
}

/** The usage limit a thread is stopped at: the one its log ends on, else the
 *  one the app saw itself (`shown`), else (an older machine) the one its
 *  continue is for, until that goes. Null once a later turn is under way: a
 *  Claude thread at its limit still counts as running to nebula, since before
 *  it stopped. */
export function stopOn(a: Pick<Agent, "status" | "status_changed_at">, h: Pick<ThreadHealth, "limit" | "continue"> | null | undefined, shown?: { text: string; at: number } | null): Stop | null {
  const c = h?.continue;
  const l = h?.limit ?? shown ?? (c && c.state !== "sent" ? { text: c.text, at: c.stopAt } : null);
  if (!l || (a.status === "running" && a.status_changed_at > l.at)) return null;
  return { text: l.text, at: l.at, onScreen: !h?.limit && !!shown, auto: c };
}

/** How long a continue that was sent has to show in the thread's log. */
export const TAKES_MS = 2 * 60_000;

/** Whether a stop still stands at `now`, and when that next changes by the
 *  clock alone (null: it won't). It stands until its reset, for good when
 *  nobody knows when that is, and past it while it goes on by itself: the
 *  minute before "continue" goes, and until its log has it. */
export function limitStands(stop: Stop, now: number): { stands: boolean; until: number | null } {
  const auto = stopOf(stop, stop.auto, stop.onScreen);
  const resetAt = resetOf(limitStop(stop, null)!, auto?.state === "sent" ? null : auto);
  if (stop.queued || auto?.state === "scheduled") return { stands: true, until: null };
  if (auto?.state === "sent") {
    const until = (auto.sentAt ?? auto.at) + TAKES_MS;
    if (now < until) return { stands: true, until };
  }
  return resetAt === null ? { stands: true, until: null } : now < resetAt ? { stands: true, until: resetAt } : { stands: false, until: null };
}

export interface StandingFacts {
  /** What Decisions lists it for: its reply's question, or a prompt in its
   *  terminal. One put off with Later is still listed there. */
  asks?: "card" | "prompt" | null;
  /** Its stop at a usage limit, while it hasn't gone on since: whether that
   *  still stands (limitStands). Null when it isn't stopped at one. */
  limit?: boolean | null;
}

/** What the label says over the thread's status; null when the status says it.
 *  - Working wins over an old question: Decisions takes a question off its
 *    list while its thread works, and lists it again if the turn ends with it
 *    still open.
 *  - A limit wins over a prompt: at a limit that's the limit's own menu, or
 *    the app's hold on a turn nobody told nebula was over. A question in its
 *    reply wins over a limit, as answering it is yours to do either way.
 *  - Past its reset a stopped turn that nebula still has under way waits for
 *    your Continue. */
export function standingOf(a: { status: AgentStatus; archived: boolean }, f: StandingFacts): Standing | null {
  if (a.archived || (a.status !== "finished" && a.status !== "needs_feedback" && a.status !== "running")) return null;
  if (a.status === "running") return f.limit === true ? "limit" : f.limit === false ? "needs" : null;
  if (a.status === "finished" && f.asks) return "needs";
  if (f.limit) return "limit";
  return a.status === "needs_feedback" ? "needs" : null;
}

/** Of a piece of work's threads, the one whose label speaks for its row: a
 *  question first, then a limit. Undefined when none says either. */
export function loudest<T>(threads: readonly T[], of: (t: T) => Standing | null | undefined): T | undefined {
  const all = threads.map((t) => ({ t, standing: of(t) }));
  return (all.find((x) => x.standing === "needs") ?? all.find((x) => x.standing))?.t;
}
