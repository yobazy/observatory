// One answer per question, for the panel that answers a thread's terminal
// (AskPanel.tsx). An answer goes in at once, but the screen it was read from
// is only read again a moment later, so the same choices stay up: tapped
// then, they'd answer whatever came next. So an answered question stays
// held until another takes its place, or HOLD_MS, when the answer was
// evidently lost and may be tried again. One that failed may be tried again
// at once. Kept per thread and not in the panel, which goes and comes back
// when a read fails. Pure, so its tests run under Node.
import { askKey } from "@shared/nebula/question";
import { readAsk, type TerminalAsk } from "./terminalAsk";

/** How long an answered question waits to go before it can be answered again. */
export const HOLD_MS = 6_000;
/** After a tick, or a choice that opens a line: the form is still asking. */
export const TICK_MS = 800;

/** What tells one ask from the next: its words and its ticks, not where the
 *  mark is, which the answer's own arrow keys move. */
export const askId = (ask: TerminalAsk): string =>
  ask.kind === "question" ? JSON.stringify([askKey(ask.q), ask.q.choices.map((c) => c.checked ?? null)]) : JSON.stringify([ask.kind, ask.tail]);

export class AnswerGate {
  private going = false;
  private watching = new Set<(asked: number) => void>();
  private sent: { id: string; label: string; until: number; done: boolean } | null = null;

  /** Take the question for an answer: false while one is on its way, or it has had its answer. */
  begin(id: string, now: number): boolean {
    if (this.going || this.held(id, now)) return false;
    this.going = true;
    return true;
  }

  /** The answer went. `stays`: the question is still up after it (a tick). */
  went(id: string, label: string, now: number, stays = false) {
    this.going = false;
    this.sent = { id, label, until: now + (stays ? TICK_MS : HOLD_MS), done: !stays };
  }

  failed() {
    this.going = false;
  }

  /** What's on screen now: another question lets the last one go for good. */
  see(id: string | null) {
    if (!this.going && this.sent && this.sent.id !== id) this.sent = null;
  }

  held(id: string, now: number): boolean {
    return !!this.sent && this.sent.id === id && now < this.sent.until;
  }

  /** The choice that answered it, to say so on it. */
  answered(id: string, now: number): string | null {
    return this.held(id, now) && this.sent!.done ? this.sent!.label : null;
  }

  /** Told of every read of its screen, even one that says what the last did
   *  (which draws nothing), and when it was asked for. */
  watch(f: (asked: number) => void): () => void {
    this.watching.add(f);
    return () => void this.watching.delete(f);
  }

  looked(asked: number) {
    for (const f of [...this.watching]) f(asked);
  }

  /** How long until a held question may be answered again. */
  left(now: number): number {
    return this.sent ? Math.max(0, this.sent.until - now) : 0;
  }
}

const gates = new Map<string, AnswerGate>();

/** A thread's gate. */
export function gateOf(hostId: string, agentId: string): AnswerGate {
  const key = `${hostId}/${agentId}`;
  let g = gates.get(key);
  if (!g) gates.set(key, (g = new AnswerGate()));
  return g;
}

/** Ordinary output separates two identical questions. A failed read doesn't. */
export function observeScreen(hostId: string, agentId: string, lines: string[] | null, asked = Date.now()) {
  const gate = gates.get(`${hostId}/${agentId}`);
  if (!gate || !lines) return;
  gate.looked(asked);
  if (!gate.left(Date.now())) return;
  const ask = readAsk(lines);
  if (!ask || ask.kind === "text") gate.see(null);
}
