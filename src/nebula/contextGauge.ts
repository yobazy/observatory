// The reply box's context gauge and the compaction row's sizes: what a
// thread's log says of its context (transcript_meter.rs), said as the gauge
// shows it. Kept free of the app so its tests run under plain Node.
//
// After Orca (MIT, Copyright (c) 2026 Lovecast Inc.): the ring's label and
// readout, src/renderer/src/components/native-chat/usage/NativeChatContextUsageRing.tsx
// and native-chat-context-usage-answer.ts.
import { tokens } from "./sessionHealth.ts";
import type { TMcp } from "./inspectorThread.ts";

/** The newest main-thread request's size. */
export interface TContext {
  /** Its input: fresh, read from the prompt cache and written to it. */
  tokens: number;
  model?: string | null;
  /** The effort it ran at; "default" is a Codex model's own. */
  effort?: string | null;
  /** The window, when the log names it (Codex). */
  window?: number | null;
  /** Unix ms. */
  at: number;
}

/** A compaction: the context's size when it started and at the next request. */
export interface TCompaction {
  /** The recap entry it wrote. */
  n?: number;
  before: number;
  after?: number | null;
  /** "manual" (a `/compact`) or "auto". */
  trigger: string;
  /** Unix ms. */
  at: number;
}

/** A usage limit the thread stopped at, in the CLI's words. */
export interface TLimit {
  text: string;
  /** Unix ms. */
  at: number;
}

/** Claude's usual window, and a 1M-context model's. */
export const CLAUDE_WINDOW = 200_000;
export const LONG_WINDOW = 1_000_000;
/** The ring takes the warning colour past this much used, the failure colour past the next. */
export const GAUGE_WARN = 80;
export const GAUGE_FAIL = 92;

const LONG = /\[1m\]|\b1m\b|1m[ -]context/i;
const CLAUDE = /claude|opus|sonnet|haiku|fable/i;

/** The window the request had: the one the log names; 1M for a model asked
 *  for with 1M context (or a request already past the usual window); the
 *  one the machine's health watcher worked out (it knows the model the
 *  thread asked for, which can say `[1m]` where the log doesn't); 200k for
 *  any other Claude model. Null when none of that says. */
export function windowOf(c: Pick<TContext, "tokens" | "model" | "window">, known?: number | null): number | null {
  if (c.window && c.window > 0) return c.window;
  const model = c.model ?? "";
  if (LONG.test(model)) return LONG_WINDOW;
  if (known && known > 0) return Math.max(known, c.tokens > CLAUDE_WINDOW ? LONG_WINDOW : 0);
  if (CLAUDE.test(model)) return c.tokens > CLAUDE_WINDOW ? LONG_WINDOW : CLAUDE_WINDOW;
  return null;
}

export type GaugeLevel = "ok" | "warn" | "fail";

export interface Gauge {
  used: number;
  window: number | null;
  /** Of the window, 0–100, rounded; null when the window isn't known. */
  pct: number | null;
  level: GaugeLevel;
  /** For screen readers: "Context 152k of 200k tokens, 76% used". */
  label: string;
  /** The card's readout: "152k / 200k (76%)", or "152k tokens". */
  readout: string;
}

/** What the gauge shows for `c`; `known` is the health watcher's window. */
export function gauge(c: TContext, known?: number | null): Gauge {
  const window = windowOf(c, known);
  const used = Math.max(0, c.tokens);
  if (window === null) {
    return { used, window, pct: null, level: "ok", label: `Context ${tokens(used)} tokens used`, readout: `${tokens(used)} tokens` };
  }
  const pct = Math.min(100, Math.round((used / window) * 100));
  const level: GaugeLevel = pct > GAUGE_FAIL ? "fail" : pct > GAUGE_WARN ? "warn" : "ok";
  return {
    used,
    window,
    pct,
    level,
    label: `Context ${tokens(used)} of ${tokens(window)} tokens, ${pct}% used`,
    readout: `${tokens(used)} / ${tokens(window)} (${pct}%)`,
  };
}

/** "152k → 9.8k tokens", or "152k tokens before" until a request has gone
 *  since; null when the log didn't say the size. */
export function compactionSizes(c: Pick<TCompaction, "before" | "after">): string | null {
  if (!(c.before > 0)) return c.after ? `${tokens(c.after)} tokens after` : null;
  return c.after ? `${tokens(c.before)} → ${tokens(c.after)} tokens` : `${tokens(c.before)} tokens before`;
}

/** Escapes and controls a terminal's output carries, for reading its words. */
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]|[\x00-\x08\x0b-\x1f]/g;

/** Whether the end of a Claude Code terminal's output is it compacting the
 *  conversation: its "Compacting conversation…" spinner, not yet followed
 *  by its word that it's done ("Compacted (ctrl+o…)", or "Conversation
 *  compacted" as other versions say it). */
export function compactingIn(output: string): boolean {
  const text = output.replace(ESCAPES, "");
  const at = text.lastIndexOf("Compacting conversation");
  return at >= 0 && at > Math.max(text.lastIndexOf("Compacted"), text.lastIndexOf("compacted"));
}

const same = (a: object | undefined, b: object | undefined) => a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b));

/** `next`'s context, compactions, limit and MCP servers, as `prev`'s
 *  objects where they say the same: the gauge, the card and the inspector's
 *  Details redraw only when they change. */
export function keepMeter<T extends { context?: TContext; compactions?: TCompaction[]; limit?: TLimit; mcp?: TMcp }>(
  prev: T | null | undefined,
  next: T,
): Pick<T, "context" | "compactions" | "limit" | "mcp"> {
  return {
    context: prev && same(prev.context, next.context) ? prev.context : next.context,
    compactions: prev && same(prev.compactions, next.compactions) ? prev.compactions : next.compactions,
    limit: prev && same(prev.limit, next.limit) ? prev.limit : next.limit,
    mcp: prev && same(prev.mcp, next.mcp) ? prev.mcp : next.mcp,
  };
}
