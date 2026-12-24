// An answer on its way from Home to the thread that asked. It's checked
// against the question as it stands just before it goes, sent once, and only
// called sent when the thread shows it has it: its turn starts, or the
// message is in its log. When neither shows, it says so and looks again
// before it offers to send twice. Free of the app, which hands in how to
// read, send and look (hubSend.ts), so tests/homeDecideHandoff.test.mjs can
// play every way it goes wrong.
import type { Shown } from "./words.ts";

export type Phase =
  /** Reading the question again; nothing has gone. */
  | "checking"
  /** Being typed into the thread. */
  | "sending"
  /** Typed; waiting for the thread to show it. */
  | "confirming"
  | "sent"
  /** In its queue here: goes when the thread can take it. */
  | "queued"
  /** Not sent, for sure. */
  | "failed"
  /** It may have arrived: look before sending again. */
  | "unknown"
  /** Not sent: the question isn't the one you answered. */
  | "changed"
  /** Not sent: the thread no longer asks it. */
  | "elsewhere";

export interface Handoff {
  id: string;
  /** The question (questionKey) and its thread. */
  key: string;
  agent: string;
  /** What's typed, and what you saw when you answered. */
  text: string;
  shown: Shown;
  phase: Phase;
  /** When it began, and when typing did. */
  at: number;
  typedAt?: number;
  why?: string;
  /** Its thread's log had the text when it was typed: this many times. */
  before?: number;
}

/** The thread's last look: what it asks now. */
export type Asks = { state: "unreadable" } | { state: "nothing" } | { state: "asks"; shown: Shown };

/** Where to look for the message once it's typed. */
export interface Trace {
  /** How many of your messages in its log are this text; null when it can't be read. */
  logged: number | null;
  /** Its text sits unsent at the thread's prompt. */
  atPrompt: boolean;
  /** Its status and when that changed; null when the thread is gone. */
  status: { status: string; at: number } | null;
  /** It still waits in the queue here. */
  queued: boolean;
}

export interface Ports {
  asks(agent: string): Promise<Asks>;
  /** Why it can't take an answer now, in words; null when it can. */
  cant(agent: string): string | null;
  send(agent: string, text: string): Promise<"sent" | "queued">;
  look(agent: string, text: string): Promise<Trace>;
  /** One answer to a thread at a time, whichever page it's from. */
  claim(agent: string): boolean;
  release(agent: string): void;
  now(): number;
  wait(ms: number): Promise<void>;
  /** Every change of phase, to show and keep. */
  put(h: Handoff): void;
}

/** How long a thread gets to show the message before it's called unconfirmed. */
export const CONFIRM_MS = 12_000;
const LOOK_MS = 700;

/** Phases where something is under way. */
export const underWay = (p: Phase) => p === "checking" || p === "sending" || p === "confirming";
export const landed = (p: Phase) => p === "sent" || p === "queued";

/** Whether the thread shows it has the message. */
function arrived(h: Handoff, t: Trace): boolean {
  if (t.logged !== null && t.logged > (h.before ?? 0)) return true;
  // Its turn began after the message was typed.
  return !!t.status && t.status.at >= (h.typedAt ?? h.at) && (t.status.status === "running" || t.status.status === "needs_feedback");
}

/** Send `h`, once. Resolves with where it got to. */
export async function handOff(h: Handoff, io: Ports): Promise<Handoff> {
  const to = (phase: Phase, more: Partial<Handoff> = {}) => {
    h = { ...h, phase, why: undefined, ...more };
    io.put(h);
    return h;
  };
  if (!io.claim(h.agent)) return h;
  try {
    to("checking");
    const cant = io.cant(h.agent);
    if (cant) return to("failed", { why: cant });
    const now = await io.asks(h.agent);
    if (now.state === "unreadable") return to("failed", { why: "The thread couldn't be read, so the question couldn't be checked" });
    if (now.state === "nothing") return to("elsewhere");
    if (!sameQuestion(h.shown, now.shown)) return to("changed");
    const seen = await io.look(h.agent, h.text);
    // The reads took a moment, and the thread may have gone on or away in it.
    const cantNow = io.cant(h.agent);
    if (cantNow) return to("failed", { why: cantNow });
    to("sending", { typedAt: io.now(), before: seen.logged ?? 0 });
    let how: "sent" | "queued";
    try {
      how = await io.send(h.agent, h.text);
    } catch (e) {
      // It can fail after the words were typed, so look before saying they weren't.
      return settle(await io.look(h.agent, h.text).catch(() => NO_TRACE), e instanceof Error ? e.message : String(e));
    }
    if (how === "queued") return to("queued");
    to("confirming");
    const end = io.now() + CONFIRM_MS;
    for (;;) {
      const t = await io.look(h.agent, h.text).catch(() => NO_TRACE);
      if (arrived(h, t)) return to("sent");
      if (io.now() >= end) return to("unknown", { why: t.atPrompt ? AT_PROMPT : "The thread hasn't shown it yet" });
      await io.wait(LOOK_MS);
    }
  } finally {
    io.release(h.agent);
  }

  function settle(t: Trace, why: string): Handoff {
    const next = judged(h, t, why);
    return to(next.phase, { why: next.why });
  }
}

const NO_TRACE: Trace = { logged: null, atPrompt: false, status: null, queued: false };
export const AT_PROMPT = "It's typed at the thread's prompt, and not sent";

/** A picture's file was written again since `a`. */
export const redrawn = (a: Shown, b: Shown) => Object.entries(b.pics).some(([p, at]) => a.pics[p] > 0 && at > 0 && a.pics[p] !== at);

export const sameQuestion = (a: Shown, b: Shown) => a.of === b.of && a.n === b.n && !redrawn(a, b);

/** What a look says about a message that may or may not have gone: "failed"
 *  only when its log can be read, isn't holding it, and nothing's at the prompt. */
function judged(h: Handoff, t: Trace, why?: string): { phase: Phase; why?: string } {
  if (arrived(h, t)) return { phase: "sent" };
  if (t.queued) return { phase: "queued" };
  if (t.atPrompt) return { phase: "unknown", why: AT_PROMPT };
  if (t.logged === null) return { phase: "unknown", why: "The thread can't be read, so there's no telling yet" };
  return { phase: "failed", why: why ?? "It never reached the thread" };
}

/** Look again for one that's unconfirmed, or that left the queue. Never sends. */
export async function lookAgain(h: Handoff, io: Pick<Ports, "look" | "put">): Promise<Handoff> {
  const next = judged(h, await io.look(h.agent, h.text).catch(() => NO_TRACE));
  const got = { ...h, phase: next.phase, why: next.why };
  io.put(got);
  return got;
}

/** As it stands after a restart: still being checked, nothing had gone; past
 *  that, it may have. */
export function afterRestart(h: Handoff): Handoff {
  if (h.phase === "checking") return { ...h, phase: "failed", why: "Observatory closed before it went" };
  if (h.phase === "sending" || h.phase === "confirming") return { ...h, phase: "unknown", why: "Observatory closed before the thread showed it" };
  return h;
}

/** `text` as a terminal or a log may reflow it. */
export const squashed = (s: string) => s.replace(/\s+/g, "");

/** How many of your messages in `entries` say `text`. */
export const timesSaid = (entries: readonly { kind: string; text: string }[], text: string): number =>
  entries.filter((e) => e.kind === "you" && squashed(e.text).includes(squashed(text))).length;

/** Whether `rows`, a thread's prompt line, hold the start of `text`. */
export function promptHolds(rows: readonly string[], text: string): boolean {
  const start = squashed(text).slice(0, 24);
  return start.length > 0 && squashed(rows.join("").replace(/[│❯>|]/g, "")).includes(start.replace(/[│❯>|]/g, ""));
}
