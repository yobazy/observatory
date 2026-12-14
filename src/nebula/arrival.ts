// How a reply is getting on, from your message to its landing (S102): the
// Read view's "Seen" under your message and the pill whose word changes in
// place where the reply will appear. Read from the thread's entries since
// your message and the agent's status. Kept free of the app (and of React)
// so the iPhone app's thread (S106) can use it too, and its tests run under
// plain Node.
import { clock, doingLine, type Entry } from "./transcript.ts";

/** Where a reply is:
 *  - sending: the daemon doesn't have your message yet, or the thread
 *    hasn't taken it (S84's Sending… and Sent).
 *  - seen: the thread took it (it's in the log) but hasn't started on it.
 *  - getting-ready: the turn is under way, with nothing new since.
 *  - thinking: between steps, or after a word mid-turn.
 *  - working: a step is running; the label says what it's doing.
 *  - waiting: it's asking you something.
 *  - landed: the turn ended with something after your message.
 *  - stopped: you stopped the turn.
 *  - idle: nothing on its way. */
export type Phase = "idle" | "sending" | "seen" | "getting-ready" | "thinking" | "working" | "waiting" | "landed" | "stopped";

/** A message this app just sent: the last entry there was when it went
 *  (its own copy is the first of yours after that), when it went (ms), and
 *  whether the daemon has it. */
export interface Sent {
  after: number;
  at: number;
  delivered: boolean;
}

export interface Arrival {
  phase: Phase;
  /** The pill's word: "Getting ready", "Thinking", "Reading sync.ts". */
  label: string;
  /** "Seen" shows under your message: taken, and the reply not in yet. */
  seen: boolean;
  /** The pill shows. */
  pill: boolean;
  /** Your message's entry, once the log has it. */
  message: number | null;
  /** When your message went (ms), for the elapsed time. */
  since: number | null;
}

type Said = Pick<Entry, "n" | "kind" | "text" | "at" | "steps">;

const IDLE: Arrival = { phase: "idle", label: "", seen: false, pill: false, message: null, since: null };

const WORDS: Partial<Record<Phase, string>> = {
  sending: "Sending",
  seen: "Seen",
  "getting-ready": "Getting ready",
  thinking: "Thinking",
  waiting: "Waiting on you",
};

/** Where the reply to your last message is. `status` is the agent's, with a
 *  turn that has ended in the log already counted as over (heldAtPrompt).
 *  `sent` is a message this app sent; without one, it's your last message
 *  in the log, followed only while the turn runs, so a thread opened later
 *  doesn't say Seen about an old message. */
export function arrivalPhase(entries: readonly Said[], status: string, sent: Sent | null): Arrival {
  const running = status === "running";
  const mine = sent
    ? entries.find((e) => e.kind === "you" && e.n > sent.after)
    : [...entries].reverse().find((e) => e.kind === "you");
  if (!sent && !running) return IDLE;
  const since = sent?.at ?? (mine ? mine.at * 1000 : null);
  const at = (phase: Phase, label = WORDS[phase] ?? "") => ({
    phase,
    label,
    seen: phase !== "sending" && phase !== "landed" && phase !== "stopped" && phase !== "idle",
    pill: phase === "getting-ready" || phase === "thinking" || phase === "working",
    message: mine?.n ?? null,
    since,
  });
  if (!mine) {
    // Not in the log yet: a running turn has it all the same (the log
    // catches up a moment later), else it's still on its way.
    if (sent && sent.delivered && running) return at("getting-ready");
    return sent ? at("sending") : IDLE;
  }
  if (status === "needs_feedback") return at("waiting");
  // A recap the CLI wrote when it compacted is neither yours nor a reply.
  const after = entries.filter((e) => e.n > mine.n && e.kind !== "summary");
  const last = after[after.length - 1];
  if (last?.kind === "stopped") return at("stopped");
  if (!running) return last ? at("landed") : at("seen");
  if (!last) return at("getting-ready");
  const step = last.kind === "steps" ? last.steps[last.steps.length - 1] : undefined;
  if (step && step.ok === null) return at("working", doingLine(step));
  return at("thinking");
}

/** The pill's time, once it's been more than 10 seconds: "12s", "1m 5s". */
export function pillTime(a: Pick<Arrival, "since">, now: number): string | null {
  if (a.since === null) return null;
  const secs = (now - a.since) / 1000;
  return Math.floor(secs) > 10 ? clock(secs) : null;
}

/** How the arrival moves, as the CSS custom properties arrival.css reads:
 *  the reply's rise, the pill word's rise and the dot's pulse. Under Reduce
 *  motion nothing travels or pulses; everything is a plain fade. */
export function arrivalMotion(reduced: boolean): Record<string, string> {
  return reduced
    ? { "--land-rise": "0px", "--word-rise": "0px", "--pill-pulse": "none" }
    : { "--land-rise": "8px", "--word-rise": "4px", "--pill-pulse": "rd-pill-breathe" };
}
