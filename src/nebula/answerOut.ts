// An answer on its way from Decisions to the thread that asked. It's typed
// once, and only called sent when the thread's log has it; until then it's on
// its way, waiting in the thread's queue, or not there yet, and says which.
// Free of the app, which hands in how to send and look (answerSend.ts), so
// tests/answerOut.test.mjs can play every way it goes wrong.

import { isCommand } from "./queueLanding.ts";

export type Phase =
  /** Being typed into the thread. */
  | "sending"
  /** In the thread's queue: it goes when its turn ends. */
  | "queued"
  /** Typed; waiting for the thread's log to show it. */
  | "confirming"
  | "sent"
  /** Nothing was typed, for sure. */
  | "failed"
  /** Typed, and its thread hasn't shown it. It may still. */
  | "unknown";

/** Where a thread's log ends: which log, and its last entry. */
export interface End {
  session: string | null;
  n: number;
}

export interface Handoff {
  id: string;
  agent: string;
  /** What the thread's log will hold once it has it. */
  text: string;
  phase: Phase;
  at: number;
  /** The question it answers: its card, or its prompt. */
  on?: string;
  /** Its thread's log just before it was typed. */
  before?: End;
  /** Its place in the thread's queue. */
  queued?: string;
  why?: string;
}

/** Words typed into a thread and not seen to arrive, kept whatever becomes of
 *  the card, so nothing is typed on top of them. */
export interface Typed {
  text: string;
  /** The question they were for. */
  on?: string;
  before: End;
}

/** Where a message typed into a thread can be seen. */
export interface Trace {
  /** The newest of your messages in its log that has this text, by number: -1
   *  for none, null when the log can't be read. */
  logged: number | null;
  end: End;
  /** Its text sits unsent at the thread's prompt; null when that can't be read. */
  atPrompt: boolean | null;
}

export interface Ports {
  /** Types it, or puts it in the thread's queue: that item's id. Throws when it can't. */
  send(): Promise<{ queued: string } | null>;
  look(agent: string, text: string): Promise<Trace>;
  /** What a queued item says now; null once it has left the queue. */
  inQueue(agent: string, id: string): string | null;
  now(): number;
  wait(ms: number): Promise<void>;
  /** Every change of phase, to show and keep. */
  put(h: Handoff): void;
}

/** How long a thread gets to show the message before it's said not to have it. */
export const CONFIRM_MS = 12_000;
const LOOK_MS = 700;
/** Something is under way: nothing else goes to its thread meanwhile. */
export const underWay = (p: Phase) => p === "sending" || p === "confirming";

export const NO_TRACE: Trace = { logged: null, end: { session: null, n: -1 }, atPrompt: null };
export const STUCK = "An earlier answer is still typed at the thread's prompt. Send it or clear it there first";
export const UNREADABLE = "The thread can't be read right now, so there'd be no telling if it arrived";

/** The log has gained the message since: the one proof that lasts. Another
 *  log than before may be a copy, so that one proves nothing. */
const inLog = (before: End | undefined, t: Trace) => t.logged !== null && !!before && t.end.session === before.session && t.logged > before.n;
/** Whether `p` still sits at its thread's prompt. */
export const stillTyped = (p: Typed, t: Trace) => t.atPrompt === true && !inLog(p.before, t);

/** What its thread says of a message that was typed: it has it, or not yet.
 *  Never "not sent": a log can lag, and not every prompt can be read. */
function judged(h: Handoff, t: Trace, why?: string): Pick<Handoff, "phase" | "why"> {
  if (inLog(h.before, t)) return { phase: "sent", why: undefined };
  if (t.atPrompt) return { phase: "unknown", why: "It's typed at the thread's prompt, and not sent" };
  return { phase: "unknown", why: why ?? (t.logged === null ? "The thread can't be read right now" : "It isn't in the thread's conversation") };
}

/** Send `h`, once. `prior`: what was last typed there and never confirmed.
 *  Resolves with where it got to: sent, queued, failed or unknown. */
export async function handOver(h: Handoff, io: Ports, prior?: Typed): Promise<Handoff> {
  const to = (more: Partial<Handoff>) => (io.put((h = { ...h, why: undefined, ...more })), h);
  const look = (text: string) => io.look(h.agent, text).catch(() => NO_TRACE);
  to({ phase: "sending" });
  const before = await look(h.text);
  if (before.logged === null) return to({ phase: "failed", why: UNREADABLE });
  if (prior) {
    const t = await look(prior.text);
    // The same words to the same question made it after all: that was this
    // answer. To an earlier question, they're no answer to this one.
    if (inLog(prior.before, t) && prior.text === h.text && prior.on === h.on) return to({ phase: "sent" });
    if (stillTyped(prior, t)) return to({ phase: "failed", why: STUCK });
  }
  to({ phase: "sending", before: before.end });
  let queued: { queued: string } | null;
  try {
    queued = await io.send();
  } catch (e) {
    // It can fail after the words were typed, so there's no telling.
    return to(judged(h, await look(h.text), e instanceof Error ? e.message : String(e)));
  }
  if (queued) return to({ phase: "queued", queued: queued.queued });
  return confirm(h, io);
}

/** Watch for one that's been typed, until its thread has it or its time is up.
 *  A command ("/compact", "! git status") is run by the CLI and never logged as
 *  your message: gone from the prompt, it went, and is never typed again. */
export async function confirm(h: Handoff, io: Pick<Ports, "look" | "now" | "wait" | "put">): Promise<Handoff> {
  const to = (more: Partial<Handoff>) => (io.put((h = { ...h, why: undefined, ...more })), h);
  to({ phase: "confirming" });
  const end = io.now() + CONFIRM_MS;
  for (;;) {
    const t = await io.look(h.agent, h.text).catch(() => NO_TRACE);
    const got = isCommand(h.text) && !t.atPrompt ? { phase: "sent" as const, why: undefined } : judged(h, t);
    if (got.phase === "sent" || io.now() >= end) return to(got);
    await io.wait(LOOK_MS);
  }
}

const holds = (whole: string, part: string) => whole.replace(/\s+/g, "").includes(part.replace(/\s+/g, ""));

/** One that waits, or waited, in its thread's queue: "left" once it's gone
 *  from there; as it stands now when you've edited it, or it's back there
 *  because its thread didn't take it. Null while there's nothing new. */
export function fromQueue(h: Handoff, io: Pick<Ports, "inQueue">): Handoff | "left" | null {
  const says = h.queued ? io.inQueue(h.agent, h.queued) : null;
  if (says === null) return h.phase === "queued" ? "left" : null;
  const same = holds(says, h.text);
  if (same && h.phase === "queued") return null;
  return { ...h, phase: "queued", why: undefined, text: same ? h.text : says };
}

/** Look again for one that isn't there yet. Never sends. */
export async function lookAgain(h: Handoff, io: Pick<Ports, "look" | "put">): Promise<Handoff> {
  const got = judged(h, await io.look(h.agent, h.text).catch(() => NO_TRACE), h.why);
  if (got.phase === "sent") io.put({ ...h, ...got });
  return { ...h, ...got };
}

/** As it stands after a restart: one with no log noted hadn't gone; past that, it may have. */
export function afterRestart<T extends Handoff>(h: T): T {
  if (!underWay(h.phase)) return h;
  return h.before ? { ...h, phase: "unknown", why: "Observatory closed before the thread showed it" } : { ...h, phase: "failed", why: "Observatory closed before it went" };
}

// ---- finding it ----

interface Said {
  n: number;
  kind: string;
  text: string;
}

/** A look at a thread, from what could be read of it: its log and its prompt
 *  each on their own, as an answer like "1 B" may be in the log from before
 *  and sit unsent at the prompt too. */
export const traceOf = (text: string, log: { session: string | null; entries: readonly Said[] } | null, rows: readonly string[] | null): Trace => ({
  logged: log && lastSaid(log.entries, text),
  end: { session: log?.session ?? null, n: log?.entries[log.entries.length - 1]?.n ?? -1 },
  atPrompt: rows && promptHolds(rows, text),
});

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
const bare = (s: string) => s.replace(/\s+/g, "").replace(/[│┃❯›>|]/g, "");

/** Whether `rows`, a thread's prompt line, hold the start or end of `text`, or
 *  the "[Pasted text …]" a CLI shows for a long one or one of several lines. */
export function promptHolds(rows: readonly string[], text: string): boolean {
  if ((text.includes("\n") || text.length > FOLDS_FROM) && /\[Pasted\b/i.test(rows.join(" "))) return true;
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
