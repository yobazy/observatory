// What a thread's terminal says once its session has ended, and starting it
// again from there. A press on Resume is answered at once and stays answered:
// it's starting, slow, or couldn't, with why and another go. It counts as
// started when the terminal hears from the new session, not when nebula has
// taken the request.
import { useEffect, useRef, useState } from "react";

/** nebula took it but nothing has come: the pane asks for the session anew. */
const REATTACH_MS = 3_000;
/** Still nothing after this: say so, and offer another go. */
const SLOW_MS = 20_000;
/** One that ends this soon after it started never really did. */
const BRIEF_MS = 8_000;

export type Resuming = { phase: "no" } | { phase: "starting" } | { phase: "slow" } | { phase: "failed"; why: string };
const NO: Resuming = { phase: "no" };

export interface Resume {
  now: Resuming;
  /** Start it again. */
  go: () => void;
  /** Its session has written something. */
  heard: () => void;
  /** Its session ended. */
  ended: (code: number | null) => void;
  /** nebula couldn't open it, and why. */
  refused: (why: string) => void;
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Starting thread `id`'s session again: `start` asks nebula to, and
 *  `reattach` has the pane open it anew. */
export function useResume(id: string | undefined, start: (id: string) => Promise<unknown>, reattach: () => void): Resume {
  const [state, setState] = useState<{ id: string | undefined; now: Resuming }>({ id, now: NO });
  // Another thread's is over with the thread.
  const now = state.id === id ? state.now : NO;
  const live = useRef({ id, now, start, reattach });
  live.current = { id, now, start, reattach };
  const timers = useRef<number[]>([]);
  const since = useRef(0);
  const stop = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  useEffect(() => {
    since.current = 0;
    return stop;
  }, [id]);
  const set = (next: Resuming) => {
    live.current.now = next;
    setState({ id: live.current.id, now: next });
  };
  const fail = (text: string) => (stop(), set({ phase: "failed", why: text }));
  // One set of handlers, which the terminal's own effect can hold on to.
  const [handlers] = useState(() => ({
    go: () => {
      const { id: at, now: was, start: ask } = live.current;
      if (!at || was.phase === "starting") return;
      stop();
      set({ phase: "starting" });
      const mine = (since.current = performance.now());
      const waits = (ms: number, f: () => void) => timers.current.push(window.setTimeout(f, ms));
      const still = () => live.current.id === at && since.current === mine && live.current.now.phase === "starting";
      waits(SLOW_MS, () => still() && set({ phase: "slow" }));
      ask(at).then(
        () => still() && waits(REATTACH_MS, () => still() && live.current.reattach()),
        (e) => still() && fail(why(e)),
      );
    },
    heard: () => {
      if (live.current.now.phase === "no") return;
      stop();
      set(NO);
    },
    ended: (code: number | null) => {
      const brief = since.current > 0 && performance.now() - since.current < BRIEF_MS;
      if (brief) fail(code ? `it ended again straight away, with code ${code}` : "it ended again straight away");
    },
    refused: (text: string) => fail(text),
  }));
  return { now, ...handlers };
}

/** `exited`: the code it ended with, or undefined for one that hasn't. */
export function SessionEnded({ exited, resume, onRead }: { exited: number | null | undefined; resume: Resume; onRead?: () => void }) {
  const { now, go } = resume;
  if (exited === undefined && now.phase === "no") return null;
  const said =
    now.phase === "starting"
      ? "Starting it again…"
      : now.phase === "slow"
        ? "It's taking longer than usual to start."
        : now.phase === "failed"
          ? `Couldn't start it: ${now.why.replace(/\.$/, "")}.`
          : exited
            ? `This session exited with code ${exited}.`
            : "This session has ended.";
  return (
    <div className={`pane-exit${now.phase === "failed" ? " is-bad" : ""}`} role="status">
      <span>{said}</span>
      {onRead && (
        <button className="btn" onClick={onRead} title="Its conversation is still here. Send a message there and it starts again.">
          Read the chat
        </button>
      )}
      <button className="btn" onClick={go} disabled={now.phase === "starting"}>
        {now.phase === "no" ? "Resume session" : now.phase === "starting" ? "Starting…" : "Try again"}
      </button>
    </div>
  );
}
