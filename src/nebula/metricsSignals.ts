// What both apps read their workflow metrics from (S79), as they happen: the
// screen you're on and for how long, a thread coming on screen (opened while
// it waited on you, its terminal opened from a reader, the thread a Start
// just made), your first key to a thread that waits (answered, from the
// reader or the terminal, and how long it had waited), a machine's link
// going and coming back, and the first content after the app starts. The
// desktop (metricsDesktop.ts) and the phone (mobile/src/metrics/) feed it
// from their own stores and navigation; it hands events to `emit`. Pure,
// with the clock handed in, so the tests run it under Node.
import type { MetricFields, MetricKind } from "./metricsSchema.ts";

export type Emit = (k: MetricKind, n: string, fields?: MetricFields) => void;

/** Screens a thread is read on rather than typed into: the terminal opened
 *  from one of these is a fallback from the reader. (`inbox` is the
 *  desktop's Decisions, `decisions` the phone's tab, S83; `tasks` its Tasks.) */
export const READER_SCREENS = new Set(["reader", "thread", "chat", "home", "inbox", "decisions", "tasks"]);

/** A thread, as a signal needs it. `key` tells threads apart (the phone's
 *  `hostId/agentId`); `since` is when its status last changed, in ms. */
export interface ThreadSeen {
  key: string;
  waiting: boolean;
  since: number;
  /** The machine it's on, as a token. */
  m?: string;
}

const SEQUENCES = /\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[@-_]/g;

/** Whether terminal input is an answer: a key that types or Enter, once
 *  escape sequences (arrows, focus reports, a terminal's own replies) and
 *  a lone Esc (stop) are taken out. */
export function isAnswerInput(data: string): boolean {
  const rest = data.replace(SEQUENCES, "").replace(/\x1b/g, "");
  return rest.length > 0;
}

/** How long a Start's thread may take to come on screen and still count. */
const OPEN_WITHIN_MS = 10 * 60_000;

export class Signals {
  private readonly emit: Emit;
  private readonly now: () => number;
  private screenName: string | null = null;
  private screenSince = 0;
  private shown: string | null = null;
  /** Waits already counted as opened, and as answered: `key@since`. */
  private opened = new Set<string>();
  private answered = new Set<string>();
  /** Threads a Start made, waiting to come on screen: key → when. */
  private started = new Map<string, number>();
  /** When each machine's link went down. */
  private down = new Map<string, number>();
  private contentAt: number | null = null;

  constructor(emit: Emit, now: () => number = Date.now) {
    this.emit = emit;
    this.now = now;
  }

  get screen() {
    return this.screenName;
  }

  /** The screen on show now; the one before is noted with its time. Null
   *  when the app goes to the background or its window loses focus. */
  setScreen(name: string | null) {
    if (name === this.screenName) return;
    const at = this.now();
    if (this.screenName) this.emit("screen", this.screenName, { ms: at - this.screenSince });
    this.screenName = name;
    this.screenSince = at;
  }

  /** A thread came on screen, in the reader or its terminal, from the
   *  screen `from`. */
  threadShown(t: ThreadSeen, on: "reader" | "terminal", from: string | null) {
    const id = `${t.key}:${on}`;
    if (this.shown === id) return;
    this.shown = id;
    const wait = `${t.key}@${t.since}`;
    if (t.waiting && !this.opened.has(wait)) {
      this.opened.add(wait);
      this.emit("action", "needs_you.open", { m: t.m });
    }
    // From a reader, the terminal is a fallback; from another terminal or a
    // list, it's just where you work.
    if (on === "terminal" && from && READER_SCREENS.has(from)) this.emit("action", "terminal.open", { from, via: t.waiting ? "waiting" : undefined, ok: true, m: t.m });
    const at = this.started.get(t.key);
    if (at !== undefined) {
      this.started.delete(t.key);
      if (this.now() - at <= OPEN_WITHIN_MS) this.emit("timing", "task.opened", { ms: this.now() - at, m: t.m });
    }
  }

  /** Nothing's on screen: the next thread shown counts afresh. */
  threadHidden() {
    this.shown = null;
  }

  /** Start made this thread: its coming on screen is timed. */
  taskStarted(key: string) {
    this.started.set(key, this.now());
  }

  /** Input went to a thread. The first answer to each wait is counted, with
   *  where it came from and how long the thread had waited. */
  input(t: ThreadSeen, data: string, via: "reader" | "terminal") {
    if (!t.waiting || !isAnswerInput(data)) return;
    const wait = `${t.key}@${t.since}`;
    if (this.answered.has(wait)) return;
    this.answered.add(wait);
    this.emit("action", "prompt.answer", { via, m: t.m });
    this.emit("timing", "needs_you.answered", { ms: Math.max(0, this.now() - t.since), via, m: t.m });
  }

  /** A machine's link, up or not. Back up after a drop, the time offline is noted. */
  link(machine: string, up: boolean) {
    const at = this.now();
    if (!up) {
      if (!this.down.has(machine)) this.down.set(machine, at);
      return;
    }
    const since = this.down.get(machine);
    if (since === undefined) return;
    this.down.delete(machine);
    this.emit("conn", "reconnect", { ms: at - since, m: machine === "-" ? undefined : machine });
  }

  /** The app went away on purpose (to the background): links it closes
   *  then aren't drops. */
  forgetLinks() {
    this.down.clear();
  }

  /** The first content is on screen, `ms` after the app started; once. */
  firstContent(ms: number) {
    if (this.contentAt !== null) return;
    this.contentAt = ms;
    this.emit("timing", "first_content", { ms });
  }
}
