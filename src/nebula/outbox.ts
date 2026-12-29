// A reply on its way, by thread, until the thread's own copy of it lands.
// Claude Code writes what you steer in to its log only once it takes it, at
// its next step and often half a minute later. So it's held here and not in
// the Read view, which goes when you look at the terminal or another thread:
// the message was still there, but it looked lost. Free of the app, so its
// tests run under Node.
import type { AgentStatus } from "./types";

export interface Outbox {
  text: string;
  /** The last entry when it went: your copy lands after it. */
  after: number;
  at: number;
  sent: boolean;
  /** Whether a turn was under way as it went. */
  working: boolean;
}

/** One whose copy hasn't come this long after it went, on a thread that
 *  isn't working, isn't coming (the turn was stopped, or it was taken back
 *  in the terminal): it isn't shown again when you come back. */
const GRACE_MS = 30_000;

/** Whether `o` went and its thread, not at work, still hasn't started on it:
 *  it may be sitting in its terminal's input, so it isn't said to be on its way. */
export function notTaken(o: Outbox, status: AgentStatus, now: number): boolean {
  return o.sent && !o.working && status !== "running" && status !== "needs_feedback" && now - o.at > GRACE_MS;
}

const out = new Map<string, Outbox>();
const listeners = new Set<() => void>();

export const outboxOf = (thread: string): Outbox | null => out.get(thread) ?? null;

export function onOutbox(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function putOutbox(thread: string, o: Outbox | null) {
  if (o) out.set(thread, o);
  else if (!out.delete(thread)) return;
  listeners.forEach((fn) => fn());
}

/** The entry that is the thread's own copy of `o`, once its log has it. */
export function landedAt(o: Outbox | null, entries: readonly { n: number; kind: string }[]): number | undefined {
  return o ? entries.find((e) => e.kind === "you" && e.n > o.after)?.n : undefined;
}

/** As the Read view opens on `thread`: let go of one that isn't coming.
 *  Tells no one, as it's called while drawing. */
export function letGoStale(thread: string, working: boolean, now: number) {
  const o = out.get(thread);
  if (o && !working && now - o.at > GRACE_MS) out.delete(thread);
}
