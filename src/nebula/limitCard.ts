// The Read view's usage-limit card and its Continue chips: which limit the
// thread stopped at, when it resets, and what the card says about it. The
// pure part, kept free of the app so its tests run under plain Node.
//
// After Orca (MIT, Copyright (c) 2026 Lovecast Inc.): its limit card's words
// and when Continue applies, src/renderer/src/components/native-chat/usage/
// native-chat-usage-limit-row-words.ts and native-chat-usage-limit-dock-state.ts,
// and the Continue after a stopped turn, NativeChatInterruptedContinue.tsx.
import { parseReset } from "./resets.ts";
import type { TLimit } from "./contextGauge.ts";
import type { AutoContinue } from "./sessionHealth.ts";

/** What "Continue" sends after a usage limit. */
export const CONTINUE_TEXT = "continue";
/** What the chip after a stopped turn sends. */
export const INTERRUPTED_TEXT = "Continue. First check whether your last step finished.";
/** A continue waits a minute past the reset: a request right on it can
 *  still be turned away (the machine's auto-continue waits as long). */
export const AFTER_RESET_MS = 60_000;

export interface LimitStop {
  /** The CLI's line. */
  text: string;
  /** When it stopped, ms. */
  at: number;
  /** When the limit resets, ms; null when the line doesn't say. */
  resetAt: number | null;
}

/** The limit the thread is stopped at: the one its log ends on, else (for a
 *  CLI without a log) the line its screen or its hook showed; null when it
 *  isn't stopped at one. */
export function limitStop(logged: TLimit | null | undefined, shown: { text: string; at: number } | null | undefined): LimitStop | null {
  const l = logged ?? shown;
  return l ? { text: l.text, at: l.at, resetAt: parseReset(l.text, l.at) } : null;
}

/** The machine's auto-continue for this stop (health/), sent or not: one
 *  from an older stop isn't this one's. A stop read off the screen
 *  (`onScreen`) is timed from when this app first saw it, so there the same
 *  line is enough: its first row, as the screen wraps it. */
export function stopOf(stop: Pick<LimitStop, "text" | "at">, auto: AutoContinue | null | undefined, onScreen = false): AutoContinue | null {
  if (!auto) return null;
  if (onScreen && auto.text.startsWith(stop.text)) return auto;
  return Math.abs(auto.stopAt - stop.at) < 10 * 60_000 ? auto : null;
}

/** The same, while it hasn't gone. */
export const autoFor = (stop: LimitStop, auto: AutoContinue | null | undefined, onScreen = false): AutoContinue | null =>
  auto?.state === "sent" ? null : stopOf(stop, auto, onScreen);

/** When the limit resets, ms: as the machine reads the plan once it has seen
 *  it full (a plan can reset sooner than the line says), else as the line
 *  says; null when neither knows. */
export const resetOf = (stop: LimitStop, auto: AutoContinue | null): number | null => (auto?.fullAt && auto.resetAt > 0 ? auto.resetAt : stop.resetAt) ?? (auto && auto.resetAt > 0 ? auto.resetAt : null);

/** "3:00 PM". */
export const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** "at 3:00 PM" today, "Mon 3:00 PM" within the week, "Dec 21, 3:00 PM" past that. */
export function when(ms: number, now: number): string {
  const d = new Date(ms);
  const day = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const days = Math.round((day(d) - day(new Date(now))) / 86_400_000);
  if (days === 0) return `at ${clock(ms)}`;
  if (days > 0 && days < 7) return `${d.toLocaleDateString("en-US", { weekday: "short" })} ${clock(ms)}`;
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${clock(ms)}`;
}

/** The card's line: "Limit reached. Resets at 3:00 PM", "Limit reached.
 *  Resets Mon 3:00 PM", "Limit reached." when nobody knows (saying so when
 *  the machine doesn't either), and "The limit has reset." once it has. */
export function limitTitle(resetAt: number | null, now: number, unknown = false): string {
  if (resetAt === null) return unknown ? "Limit reached. Reset time not known." : "Limit reached.";
  return resetAt <= now ? "The limit has reset." : `Limit reached. Resets ${when(resetAt, now)}`;
}

/** Whether Continue can go now: the reset has passed, or nobody knows when it is. */
export const canContinue = (resetAt: number | null, now: number) => resetAt === null || now >= resetAt;

/** Whether the card offers another agent: until a reset it knows of has
 *  passed, so for good when the limit's line doesn't say when that is. */
export const offersAnother = (resetAt: number | null, now: number) => resetAt === null || now < resetAt;

/** When "Continue when it resets" sends it. */
export const continueAt = (resetAt: number) => resetAt + AFTER_RESET_MS;

/** "Continues at 3:01 PM", or "Continues by itself at 3:01 PM" for the machine's own. */
export function continuesLine(at: number, now: number, byMachine: boolean): string {
  return at <= now ? "Continuing now…" : `Continues ${byMachine ? "by itself " : ""}${when(at, now)}`;
}

/** The chip after a stopped turn shows while that's the thread's last word,
 *  nothing's on its way since, and the box is empty. */
export function offersContinue(p: { lastKind: string | undefined; draft: string; sending: boolean; queued: number; working: boolean }): boolean {
  return p.lastKind === "stopped" && !p.draft.trim() && !p.sending && p.queued === 0 && !p.working;
}
