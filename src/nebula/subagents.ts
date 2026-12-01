// Subagents in the Read view: each call that sends one off (Agent, or Task in
// older Claude Code) reads as a row saying how it's going, how long it's run
// and what it spent, and opens to what it did. Kept free of the app so its
// tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/subagents/NativeChatSubagentRun.tsx,
// src/shared/native-chat/transcript/subagents/native-chat-subagent-group-header.ts

import { clock, type Entry, type TStep } from "./transcript.ts";
import type { AgentStatus } from "./types.ts";

export type SubagentState = "running" | "done" | "failed" | "stopped";

export interface Subagent {
  /** The call's tool-use id, which its log is found by. */
  call?: string;
  /** The CLI's id for it, when its result said. */
  agentId?: string;
  /** What it was sent to do. */
  about: string;
  /** Its kind: "Explore". */
  kind?: string;
  tokens?: number;
  state: SubagentState;
  background: boolean;
  /** When it was sent off and when it ended, Unix ms, when known. */
  startMs?: number;
  endMs?: number;
  /** How long it ran, as the CLI counted it. */
  ms?: number;
}

const SENDS = new Set(["Agent", "Task"]);
export const isSubagentStep = (s: TStep) => SENDS.has(s.tool);

/** Where the thread is: still running (the daemon says so while subagents
 *  are out, even past the turn), and whether this call is from the turn
 *  under way. */
export interface Live {
  running: boolean;
  thisTurn: boolean;
}

/** Whether a thread with this status still has its subagents going. One
 *  waiting on you (a permission prompt) hasn't stopped them: they carry on
 *  once you answer. */
export const subagentsRunning = (status: AgentStatus) => status === "running" || status === "needs_feedback";

/** How a subagent is going. One with no word back is running while its
 *  thread is (a call in the background, while the thread runs at all; one
 *  it waits on, while its turn does) and stopped once not. */
export function subagentState(s: TStep, live: Live): SubagentState {
  const run = s.agent;
  // Stopped by you, it reads as an error to the CLI.
  if (s.ok === false) return run?.ended === "interrupted" ? "stopped" : "failed";
  if (run?.background) {
    if (run.ended === undefined) return live.running ? "running" : "stopped";
    if (run.ended === "completed") return "done";
    return run.ended === "failed" ? "failed" : "stopped";
  }
  if (s.ok === null) return live.running && live.thisTurn ? "running" : "stopped";
  return "done";
}

/** A subagent call as its row draws it, or null for any other step. */
export function subagentOf(s: TStep, live: Live): Subagent | null {
  if (!isSubagentStep(s)) return null;
  const run = s.agent ?? {};
  const sub: Subagent = { about: s.target.trim() || "Subagent", state: subagentState(s, live), background: !!run.background };
  if (s.id) sub.call = s.id;
  if (run.id) sub.agentId = run.id;
  if (run.kind) sub.kind = run.kind;
  if (run.tokens !== undefined) sub.tokens = run.tokens;
  if (s.startMs !== undefined) sub.startMs = s.startMs;
  // A background call came back at once: it ends when the CLI says so.
  const ended = !run.background || run.ended !== undefined;
  if (s.endMs !== undefined && ended) sub.endMs = s.endMs;
  if (run.ms !== undefined) sub.ms = run.ms;
  return sub;
}

/** "1m 4s": how long it's run, up to `now` while it runs. Null when the
 *  log doesn't say. What the CLI counted wins once it's over. */
export function subagentClock(sub: Subagent, now: number): string | null {
  if (sub.state === "running") return sub.startMs === undefined ? null : clock((now - sub.startMs) / 1000);
  if (sub.ms !== undefined) return clock(sub.ms / 1000);
  if (sub.startMs !== undefined && sub.endMs !== undefined && sub.endMs >= sub.startMs) return clock((sub.endMs - sub.startMs) / 1000);
  return null;
}

/** "18.3k tokens". */
export function tokensLine(n: number): string {
  const short =
    n < 1_000 ? String(Math.round(n)) : `${(n < 1_000_000 ? n / 1_000 : n / 1_000_000).toFixed(1).replace(/\.0$/, "")}${n < 1_000_000 ? "k" : "M"}`;
  return `${short} ${n === 1 ? "token" : "tokens"}`;
}

const SAID: Record<SubagentState, string> = { running: "Running", done: "Done", failed: "Failed", stopped: "Stopped" };

/** "Running", "Done": how it's going, in words, for its row and its sheet. */
export function stateLine(sub: Subagent): string {
  return sub.state === "running" && sub.background ? "Running in the background" : SAID[sub.state];
}

/** The first entry with a subagent still out in the background, if any: the
 *  CLI's word on how it ended lands on that entry's step, however far back,
 *  so the thread is read again from there until it does. */
export function waitingFrom(entries: Entry[]): number | null {
  for (const e of entries)
    if (e.steps.some((s) => s.agent?.background && s.agent.ended === undefined && s.ok !== false)) return e.n;
  return null;
}

/** The number of the last entry that started a turn: your message, or a
 *  stop. Calls after it are this turn's. */
export function turnStart(entries: Entry[]): number {
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i].kind === "you" || entries[i].kind === "stopped") return entries[i].n;
  return -1;
}
