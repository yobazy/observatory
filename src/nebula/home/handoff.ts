// An answer on its way from Home to the thread that asked. It's checked
// against the question as it stands just before it goes, sent once, and only
// called sent when the thread shows it has it: the message is in its log, or
// its turn starts right after typing. When neither shows, it says so and looks again
// before it offers to send twice. Free of the app, which hands in how to
// read, send and look (send.ts), so tests/homeDecideHandoff.test.mjs can
// play every way it goes wrong.
import { NotNow } from "../sendClaims.ts";
import type { Shown } from "./words.ts";

export type Phase =
  /** Reading the question again; nothing has gone. */
  | "checking"
  /** Being typed into the thread. */
  | "sending"
  /** Typed; waiting for the thread to show it. */
  | "confirming"
  | "sent"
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
  /** Its thread's log just before it was typed: which, and its last entry. */
  before?: { session: string | null; n: number };
  /** What Home last typed into this thread that was never confirmed. */
  prior?: Typed;
  /** It's been looked for since, and still isn't confirmed. */
  checked?: boolean;
}

/** Words typed into a thread and not seen to arrive: kept whatever becomes of
 *  the card, so nothing is typed on top of them. */
export interface Typed {
  text: string;
  /** The reply they answered. */
  n: number;
  before: { session: string | null; n: number };
}

/** The thread's last look: what it asks now. */
export type Asks = { state: "unreadable" } | { state: "nothing" } | { state: "asks"; shown: Shown };

/** Where to look for the message once it's typed. */
export interface Trace {
  /** The newest of your messages in its log that is this text, by number: -1
   *  for none, null when the log can't be read. */
  logged: number | null;
  /** Which log that is, and its last entry. */
  end: { session: string | null; n: number };
  /** Its text sits unsent at the thread's prompt; null when its screen can't be read. */
  atPrompt: boolean | null;
  /** Its status and when that changed; null when the thread is gone. */
  status: { status: string; at: number } | null;
}

export interface Ports {
  asks(agent: string): Promise<Asks>;
  /** Why it can't take an answer now, in words; null when it can. */
  cant(agent: string): string | null;
  /** Types it now, or throws: NotNow when nothing was typed. It never waits
   *  in a queue, where the thread could ask something else first. */
  send(agent: string, text: string): Promise<unknown>;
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

/** Its log has gained the message since it was typed: the one proof that
 *  lasts. Another log than before may be a copy, so that one proves nothing. */
const inLog = (h: Pick<Handoff, "before">, t: Trace) => t.logged !== null && !!h.before && t.end.session === h.before.session && t.logged > h.before.n;
/** Its turn began right after typing. For a log that can't be read, and only
 *  in the moments after: a turn can be about anything. */
const began = (h: Handoff, t: Trace) =>
  t.logged === null && t.atPrompt === false && !!t.status && t.status.at >= (h.typedAt ?? h.at) && (t.status.status === "running" || t.status.status === "needs_feedback");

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
    // One from before may have made it since: that settles it, whatever the
    // thread is doing with it now.
    if (h.prior && h.prior.n === h.shown.n && inLog(h.prior, await io.look(h.agent, h.prior.text).catch(() => NO_TRACE)))
      return to(h.prior.text === h.text ? "sent" : "elsewhere");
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
    if (seen.logged === null) return to("failed", { why: "The thread couldn't be read, so there'd be no telling if it arrived" });
    // Or it still sits at the prompt: nothing goes on top, whatever this one says.
    if (h.prior) {
      if (stillThere(h.prior, await io.look(h.agent, h.prior.text))) return to("failed", { why: STUCK });
      const cantStill = io.cant(h.agent);
      if (cantStill) return to("failed", { why: cantStill });
    }
    to("sending", { typedAt: io.now(), before: seen.end });
    try {
      await io.send(h.agent, h.text);
    } catch (e) {
      if (e instanceof NotNow) return to("failed", { why: e.message });
      // It can fail after the words were typed, so there's no telling.
      const next = judged(h, await io.look(h.agent, h.text).catch(() => NO_TRACE), e instanceof Error ? e.message : String(e));
      return to(next.phase, { why: next.why });
    }
    to("confirming");
    const end = io.now() + CONFIRM_MS;
    for (;;) {
      const t = await io.look(h.agent, h.text).catch(() => NO_TRACE);
      // A log that can be read has the last word.
      if (inLog(h, t) || began(h, t)) return to("sent");
      if (io.now() >= end) return to("unknown", { why: judged(h, t).why });
      await io.wait(LOOK_MS);
    }
  } finally {
    io.release(h.agent);
  }
}

export const NO_TRACE: Trace = { logged: null, end: { session: null, n: -1 }, atPrompt: null, status: null };
export const STUCK = "An earlier answer is still typed at the thread's prompt. Send it or clear it there first";
/** Whether `p` still sits at its thread's prompt. */
export const stillThere = (p: Typed, t: Trace) => t.atPrompt === true && !inLog(p, t);
export const AT_PROMPT = "It's typed at the thread's prompt, and not sent";

/** A picture's file was written again since `a`. */
export const redrawn = (a: Shown, b: Shown) => Object.entries(b.pics).some(([p, at]) => a.pics[p] > 0 && at > 0 && a.pics[p] !== at);

export const sameQuestion = (a: Shown, b: Shown) => a.of === b.of && a.n === b.n && !redrawn(a, b);

/** What its thread says about a message that was typed: it has it, or there's
 *  no telling. Never "not sent": a log can lag, a CLI can hold a message, and
 *  not every prompt can be read, so whether it goes again is yours to say. */
function judged(h: Handoff, t: Trace, why?: string): { phase: "sent" | "unknown"; why?: string } {
  if (inLog(h, t)) return { phase: "sent" };
  if (t.atPrompt) return { phase: "unknown", why: AT_PROMPT };
  return { phase: "unknown", why: why ?? (t.logged === null ? "The thread can't be read right now" : "It isn't in the thread's log yet") };
}

/** Look again for one that's unconfirmed. Never sends. */
export async function lookAgain(h: Handoff, io: Pick<Ports, "look" | "put">): Promise<Handoff> {
  const got: Handoff = { ...h, ...judged(h, await io.look(h.agent, h.text).catch(() => NO_TRACE)), checked: true };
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

/** A look at a thread, from what could be read of it: its log and its prompt
 *  are each told on their own, as an answer like "1 B" may be in the log
 *  from before and sit unsent at the prompt too. */
export const traceOf = (text: string, log: { session: string | null; entries: readonly Said[] } | null, rows: readonly string[] | null, status: Trace["status"]): Trace => ({
  logged: log && lastSaid(log.entries, text),
  end: { session: log?.session ?? null, n: log?.entries[log.entries.length - 1]?.n ?? -1 },
  atPrompt: rows && promptHolds(rows, text),
  status,
});
interface Said {
  n: number;
  kind: string;
  text: string;
}

/** Past this a log may clip your message (transcript.rs keeps 8,000). */
const LOGS_KEEP = 7_000;

/** The newest of your messages in `entries` that says `text`, as words of
 *  their own ("1 B" isn't in "v1 Beta"), by number; -1 for none. */
export function lastSaid(entries: readonly Said[], text: string): number {
  const long = text.length > LOGS_KEEP;
  const words = text.trim().slice(0, LOGS_KEEP).split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const said = new RegExp(`(?<![\\p{L}\\p{N}])${words.join("\\s*")}${long ? "" : "(?![\\p{L}\\p{N}])"}`, "u");
  return entries.filter((e) => e.kind === "you" && said.test(e.text)).pop()?.n ?? -1;
}

/** Shorter than any CLI folds. */
const FOLDS_FROM = 200;

/** Whether `rows`, a thread's prompt line, hold the start or end of `text`, or the
 *  "[Pasted text …]" a CLI shows for a long one or one of several lines. */
export function promptHolds(rows: readonly string[], text: string): boolean {
  if ((text.includes("\n") || text.length > FOLDS_FROM) && /\[Pasted\b/i.test(rows.join(" "))) return true;
  const bare = (s: string) => squashed(s).replace(/[│┃❯›>|]/g, "");
  const said = bare(text);
  if (!said) return false;
  const lines = rows.map(bare);
  // From its mark, or its first words where a bar draws the box.
  const top = Math.max(0, rows.findIndex((r) => /[^\s│┃]/.test(r)));
  const gap = lines.indexOf("", top + 1);
  // A short one only in the box's first lines: with no rule under the box, the
  // CLI's own footer follows, and may say the same word.
  if (said.length < 24) return lines.slice(top, gap < 0 ? undefined : gap).join("").includes(bare(text.trim().split(/\n\s*\n/)[0]));
  const there = lines.join("");
  return there.includes(said.slice(0, 24)) || there.includes(said.slice(-24));
}
