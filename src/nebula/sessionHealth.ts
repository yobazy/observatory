// Session health (S85): how full a thread's context is, the compactions run
// while it sat idle, and its auto-continue after a usage limit. The machine
// works these out (src-tauri health/: `threads_health`, the
// `observatory://health` event); this is the pure part both apps share: the
// meter's percent, level and words, the divider's line, the auto-continue
// card's line, and where a divider goes in a transcript. The phone imports
// it as `@shared/nebula/sessionHealth`.
//
// After Orca (MIT, Copyright (c) 2026 Lovecast Inc.): its context meter
// ("62% context left", a warning from 80% used, stronger from 90%), the
// "Context compacted while idle" divider and NativeChatUsageLimitCard's
// "Auto at {time}" / "Don't auto-continue".

export interface ThreadContext {
  /** Tokens in the context now. */
  used: number;
  /** The model's window. */
  window: number;
  model: string | null;
  /** Unix ms it was measured. */
  at: number;
  /** A guess, after a compaction and before the next request. */
  estimated: boolean;
}

export interface Compaction {
  /** Unix ms Claude Code logged it. */
  at: number;
  before: number;
  after: number;
  estimated: boolean;
  /** Unix ms `/compact` was typed. */
  sentAt: number;
}

export interface AutoContinue {
  stopAt: number;
  /** The limit's line. */
  text: string;
  /** When the limit resets, by its line, else by the plan's full window; 0
   *  while the machine doesn't know. */
  resetAt: number;
  /** When it's continued (a minute after the reset); 0 as above. */
  at: number;
  /** "unknown": neither the line nor the plan says when it resets, so nothing
   *  is scheduled; the machine looks at the plan again while that could tell. */
  state: "scheduled" | "unknown" | "sent" | "skipped";
  /** Why it's skipped: "off" (Settings) or "off for this thread". */
  why?: string;
  sentAt?: number;
  /** When the machine last read the plan as full since the stop: from then on
   *  its times are the plan's, whatever the line says. */
  fullAt?: number;
}

/** A thread stopped at a usage limit, as its machine has it now. */
export interface LimitNow {
  /** When it stopped, ms. */
  at: number;
  /** The limit's line. */
  text: string;
  /** Whether its plan is used up still; null when that isn't known. */
  full: boolean | null;
  /** When there's room again, ms, as far as anyone knows. */
  until: number | null;
  /** Its CLI has its limit menu up. */
  menu: boolean;
  /** Why only you can answer that menu. */
  odd: string | null;
}

export interface ThreadHealth {
  agent: string;
  context: ThreadContext | null;
  compactions: Compaction[];
  continue: AutoContinue | null;
  /** Undefined from an older machine. */
  limit?: LimitNow | null;
  noCompact: boolean;
  noContinue: boolean;
}

export interface HealthSettings {
  idleCompaction: boolean;
  autoContinue: boolean;
  /** Who acts on the machine's threads: its serve, the desktop app, or none. */
  runner: "serve" | "app" | null;
}

export const HEALTH_EVENT = "observatory://health";

/** A warning from 80% used, a stronger one from 90%. */
export const CONTEXT_WARN = 80;
export const CONTEXT_HIGH = 90;

export type ContextLevel = "ok" | "warn" | "high";

/** How much of the window is used, 0–100, as shown. */
export function usedPercent(c: Pick<ThreadContext, "used" | "window">): number {
  if (!(c.window > 0) || !(c.used > 0)) return 0;
  return Math.min(100, Math.max(0, Math.round((c.used / c.window) * 100)));
}

export const leftPercent = (c: Pick<ThreadContext, "used" | "window">) => 100 - usedPercent(c);

/** By the percent as shown, so "80% used" is never plain. */
export function contextLevel(c: Pick<ThreadContext, "used" | "window">): ContextLevel {
  const p = usedPercent(c);
  return p >= CONTEXT_HIGH ? "high" : p >= CONTEXT_WARN ? "warn" : "ok";
}

/** "62% context left"; "about 62% context left" while it's a guess. */
export function contextLabel(c: ThreadContext): string {
  return `${c.estimated ? "about " : ""}${leftPercent(c)}% context left`;
}

/** Tokens, short: 950, 9.8k, 12k, 234k, 1.2M. */
export function tokens(n: number): string {
  if (!(n > 0)) return "0";
  if (n < 1000) return String(Math.round(n));
  if (n < 9_950) return `${Math.round(n / 100) / 10}k`;
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  const m = n / 1_000_000;
  return `${m >= 10 ? Math.round(m) : Math.round(m * 10) / 10}M`;
}

/** "234k of 1M tokens". */
export const contextDetail = (c: ThreadContext) => `${c.estimated ? "≈" : ""}${tokens(c.used)} of ${tokens(c.window)} tokens`;

/** Rows show the meter only from the warning on. */
export const showOnRow = (c: ThreadContext | null | undefined): c is ThreadContext => !!c && usedPercent(c) >= CONTEXT_WARN;

/** "Context compacted while idle · 234k → 25k". */
export function compactionLine(c: Compaction): string {
  return `Context compacted while idle · ${tokens(c.before)} → ${c.estimated ? "≈" : ""}${tokens(c.after)}`;
}

/** "3:04 pm", with the weekday when it isn't today. */
export function clockTime(ms: number, now: number = Date.now()): string {
  const d = new Date(ms);
  const h = d.getHours();
  const time = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return time;
  return `${d.toLocaleDateString("en-US", { weekday: "short" })} ${time}`;
}

/** What the auto-continue card says, or null when there's nothing to say. */
export function continueLine(c: AutoContinue | null | undefined, now: number = Date.now()): string | null {
  if (!c) return null;
  switch (c.state) {
    case "scheduled":
      return c.at <= now ? "Continuing now…" : `Auto-continue at ${clockTime(c.at, now)}`;
    case "unknown":
      return "Reset time not known";
    case "sent":
      return `Continued at ${clockTime(c.sentAt ?? c.at, now)}`;
    case "skipped":
      return c.why === "off for this thread" ? "Won't auto-continue" : "Auto-continue is off in Settings";
  }
}

/** Whether the card offers "Don't" (still to come) or "Auto-continue" (turned off for the thread). */
export const canStop = (c: AutoContinue | null | undefined) => c?.state === "scheduled" || c?.state === "unknown";
export const canResume = (c: AutoContinue | null | undefined) => c?.state === "skipped" && c.why === "off for this thread";

/** Whether `e` (a transcript entry, its `at` in Unix seconds) is the recap
 *  Claude Code wrote for compaction `c`: a summary entry from just before
 *  `/compact` went to a few minutes after it was logged. */
export const recapOf = (c: Compaction, e: { at: number; kind: string }) =>
  e.kind === "summary" && e.at * 1000 >= c.sentAt - 60_000 && e.at * 1000 <= c.at + 5 * 60_000;

/** Where each compaction's divider goes in a transcript: before its recap,
 *  else before the first entry after it, else at the end. Keyed by the
 *  entry's index. */
export function dividersAt(entries: { at: number; kind: string }[], compactions: Compaction[]): Map<number, Compaction> {
  const out = new Map<number, Compaction>();
  for (const c of compactions) {
    let i = entries.findIndex((e) => recapOf(c, e));
    if (i < 0) i = entries.findIndex((e) => e.at * 1000 >= c.at);
    if (i < 0) i = entries.length;
    if (!out.has(i)) out.set(i, c);
  }
  return out;
}

/** A thread's health folded into the map kept by agent. */
export function withHealth(map: Record<string, ThreadHealth>, h: ThreadHealth): Record<string, ThreadHealth> {
  return { ...map, [h.agent]: h };
}

/** Several threads' at once, into one copy of the map; the last word on a
 *  thread wins. */
export function withAllHealth(map: Record<string, ThreadHealth>, all: ThreadHealth[]): Record<string, ThreadHealth> {
  return { ...map, ...Object.fromEntries(all.map((h) => [h.agent, h])) };
}

/** All one machine says, in place of what the map had of its threads
 *  (`its`); every other machine's stay. */
export function withMachine(map: Record<string, ThreadHealth>, all: ThreadHealth[], its: (agent: string) => boolean): Record<string, ThreadHealth> {
  return withAllHealth(Object.fromEntries(Object.entries(map).filter(([id]) => !its(id))), all);
}

/** Holds what's added for `ms` and hands it to `use` together, in order.
 *  `flush` hands over what's held now. */
export function gather<T>(use: (all: T[]) => void, ms = 100): { add: (one: T) => void; flush: () => void } {
  let held: T[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const all = held;
    held = [];
    if (all.length) use(all);
  };
  return {
    add: (one) => {
      held.push(one);
      timer ??= setTimeout(flush, ms);
    },
    flush,
  };
}
