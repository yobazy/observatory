// Which events wake a lead (S150). The desk shows threads, PRs and checks
// live, so most events need nothing said: they're held, and go with the next
// line the lead must act on or with your next message. Kept free of the app
// so its tests run under plain Node.
import { LINE_PREFIX, type LeadEvent } from "./lead.ts";
import type { Report } from "./leadActions.ts";
import { digest, overtaken, unfold } from "./leadDigest.ts";
import { needsNothing, type Knew } from "./leadQuiet.ts";

/** What a lead's own threads are to it. */
export interface Minding {
  /** A thread it started (S28): its DONE report wakes it, not its turns. */
  started: (threadId: string) => boolean;
  /** A thread it nudged lately: it's waiting to hear. */
  nudged: (threadId: string) => boolean;
}

/** Whether an event is for the lead to act on now. Something broke, always;
 *  a thread it's minding moved on; anything else the desk already shows. */
export function wakes(e: Pick<LeadEvent, "kind" | "threadId">, m: Minding): boolean {
  const mine = m.started(e.threadId);
  switch (e.kind) {
    case "failed":
    case "stalled":
    case "CI failed":
      return true;
    case "CI passed":
    case "PR merged":
    case "safe to close":
      return mine || m.nudged(e.threadId);
    case "finished":
      return !mine && m.nudged(e.threadId);
    case "needs you":
    case "PR opened":
      return false;
  }
}

/** Whether what came of an action line is for the lead to act on: what was
 *  refused, unless it's done already or the app's to do (leadQuiet.ts), and
 *  your answer to what it asked. */
export const reportWakes = (r: Report, knew?: Knew) => (r.kind === "refused" && !needsNothing(r, knew)) || r.kind === "answered" || r.kind === "held";

/** One event per PR and commit: every thread on its branch raises the same one. */
export function oncePerPr(events: LeadEvent[]): LeadEvent[] {
  const seen = new Set<string>();
  return events.filter((e) => {
    if (e.pr === undefined) return true;
    const key = `${e.leadId}|${e.kind}|${e.pr}|${e.mark ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Held lines kept per lead. */
export const MAX_HELD = 40;
/** What stands for the held lines there was no room to keep. */
export const DROPPED = `${LINE_PREFIX}more routine updates than Observatory keeps came before these, and the oldest were dropped: look at your threads and PRs as they are now`;

/** What a held line is about: its kind and its thread, so a thread that ends
 *  ten turns is one line, its latest. */
function topic(line: string): string {
  const body = line.slice(LINE_PREFIX.length);
  // The top lead's list of leads: only how it is now.
  if (body.startsWith("leads: ")) return "leads";
  const kind = /^(finished|needs you|safe to close|PR opened|CI passed|PR merged)(?: #\d+)?:/.exec(body)?.[1];
  const thread = /\(agent ([\w-]+)\)/.exec(body)?.[1];
  return kind && thread ? `${kind}|${thread}` : body;
}

/** `held` with `lines` after it, the newest of each topic, the oldest dropped
 *  past MAX_HELD. */
export function hold(held: readonly string[], lines: readonly string[]): string[] {
  const out = new Map<string, string>();
  for (const line of [...held, ...lines]) {
    const key = topic(line);
    out.delete(key);
    out.set(key, line);
  }
  // And none that a later one has overtaken (leadDigest.ts): a thread that
  // finished and then merged is one line, not three.
  const kept = overtaken([...out.values()]).filter((l) => l !== DROPPED);
  // Past what's kept, the oldest go, and the lead is told that some did.
  return kept.length > MAX_HELD || [...held, ...lines].includes(DROPPED) ? [DROPPED, ...kept.slice(1 - MAX_HELD)] : kept;
}

/** Your message with the held lines under it, digested (leadDigest.ts), so
 *  the lead answers from how things are now and your words aren't buried. */
export const withHeld = (text: string, held: readonly string[]) => (held.length ? `${text.trimEnd()}\n\n${digest(held).join("\n")}` : text);

/** A message of yours without the held lines under it, and those lines. */
export function splitHeld(text: string): { words: string; lines: string[] } {
  // Digested lines are read as the ones they were made from.
  if (text.trimStart().startsWith(LINE_PREFIX)) return { words: "", lines: text.split("\n").flatMap(unfold) };
  const at = text.indexOf(`\n\n${LINE_PREFIX}`);
  return at < 0 ? { words: text, lines: [] } : { words: text.slice(0, at), lines: text.slice(at + 2).split("\n").flatMap(unfold) };
}
