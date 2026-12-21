// A Claude turn can end without the Stop hook nebula listens for: an API
// error the CLI gives up on, say. It's back at its input box, but the daemon
// keeps the row "running" for good, so the thread reads as working and its
// queued prompts wait. These say when its screen and log show it's stopped
// (stallWatch.ts holds it as finished). A Codex turn can end unheard too: its
// hooks run without nebula's environment (codexSession.ts), and the status it
// prints to the terminal can stay at working after the turn is over. Kept
// free of the app so its tests run under Node.
import { findQuestion, lastRows, looksLikePicker } from "./question.ts";

/** How long its terminal has to sit still at an idle prompt, and the row
 *  have been running, before it counts as stopped. A working CLI redraws its
 *  spinner every second, so a quiet minute is a long one. */
export const QUIET_MS = 45_000;

/** The same for a Codex turn its log says is over: only long enough for the
 *  daemon to say so itself. */
export const SETTLE_MS = 5_000;

/** The CLI is mid-turn: its spinner's hint, or the spinner line itself
 *  ("✻ Thinking… (12s · ↓ 300 tokens)"), which a narrow window can cut the
 *  hint off, and Codex's "• Working (12s • esc to interrupt)". */
const BUSY = [/^\s*[•◦]\s+Working \(/, /esc to interrupt|ctrl\+c to (stop|cancel)/i, /^\s*[·✢✳✶✻✽*]\s+\S[^…]*…/];

/** Its screen shows a turn under way: the spinner in its bottom rows. */
export function screenBusy(lines: string[]): boolean {
  return lastRows(lines, 12).some((l) => BUSY.some((re) => re.test(l)));
}

/** Its screen shows it waiting at its input box: no spinner, and no menu or
 *  question (that's waiting on you, which the daemon reports itself). */
export function screenIdle(lines: string[]): boolean {
  if (screenBusy(lines)) return false;
  return !looksLikePicker(lines) && !findQuestion(lines);
}

/** Running by the daemon, yet stopped: quiet at an idle prompt since
 *  `idleSince`, and its log ends on a turn that never finished (`hasLog`,
 *  and no turn ending since it went running). A turn that did end, with
 *  subagents still out, is held at running on purpose (heldAtPrompt); but
 *  not Codex's, whose subagents the daemon doesn't hear of. */
export function stalled(
  a: { status: string; status_changed_at: number; kind?: string },
  idleSince: number | null,
  log: { turnEndedAt?: number | null } | null,
  now = Date.now(),
): boolean {
  if (a.status !== "running" || idleSince === null || !log) return false;
  const ended = (log.turnEndedAt ?? 0) > a.status_changed_at;
  if (ended) return a.kind === "codex" && now - idleSince >= SETTLE_MS;
  return now - idleSince >= QUIET_MS && now - a.status_changed_at >= QUIET_MS;
}

/** Whether its log is worth reading for `stalled`, and how long it's been
 *  still: "settled" when only a turn the log says is over would count,
 *  "quiet" when one that never finished would too. */
export function worthReading(
  a: { status: string; status_changed_at: number; kind?: string },
  idleSince: number | null,
  now = Date.now(),
): "settled" | "quiet" | null {
  if (stalled(a, idleSince, {}, now)) return "quiet";
  return stalled(a, idleSince, { turnEndedAt: Infinity }, now) ? "settled" : null;
}
