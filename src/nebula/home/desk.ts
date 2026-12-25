// Where you are on Home: Decide, Resume or New task, the question on screen,
// and how the run of decisions stands. It's kept while the app runs, so
// leaving Home and coming back finds the same card. New questions join the
// queue behind it; only you move it on.
import { useSyncExternalStore } from "react";
import type { Waiting } from "../waiting";
import { readPutOffs, type PutOff } from "./later";
import { Kept, record } from "./kept";
import type { Shown } from "./words";

export type Mode = "decide" | "resume" | "new";

export interface Desk {
  /** Null until the first read says which to open on. */
  mode: Mode | null;
  /** You picked it: new questions don't change it. */
  chosen: boolean;
  /** The question on screen, as last seen, and its project. */
  current: { w: Waiting; project: string; since: number } | null;
  /** This run: how many went, and until when the others were put off. */
  run: { sent: number; saved: string[] };
  /** The run came to its end; `finished` once you said so. */
  stopped: boolean;
  finished: boolean;
  /** Said to a screen reader when a card comes up. */
  announce: string;
}

let desk: Desk = { mode: null, chosen: false, current: null, run: { sent: 0, saved: [] }, stopped: false, finished: false, announce: "" };
const subs = new Set<() => void>();

export const getDesk = () => desk;
export function setDesk(next: Partial<Desk>) {
  desk = { ...desk, ...next };
  subs.forEach((f) => f());
}
export const useDesk = (): Desk =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => desk,
  );

/** A view picked by hand, or by what needs its page (a task to edit). */
export const chooseMode = (mode: Mode) => setDesk({ mode, chosen: true });

/** The card that comes next, or the end of the run. */
export function showCard(next: { w: Waiting; project: string } | null, says = "") {
  setDesk(next ? { current: { ...next, since: Date.now() }, stopped: false, finished: false, announce: says } : { current: null, stopped: true, announce: says });
}

export const newRun = () => setDesk({ run: { sent: 0, saved: [] }, stopped: false, finished: false });

// ---- kept over a restart ----

/** Put off with Later, by thread. */
export const putOffs = new Kept<Record<string, PutOff>>("observatory.home.later", (raw) => readPutOffs(raw, Date.now()));

/** What each question said when you last looked, by thread; `changes` when
 *  you were asking for changes instead of picking. */
export type Looked = Shown & { changes?: boolean };
export const looked = new Kept<Record<string, Looked>>("observatory.home.looked", record<Looked>((s) => typeof s.of === "string" && Array.isArray(s.asks) && !!s.pics));

const LOOKED_MAX = 200;
export const look = (agent: string, now: Looked) =>
  looked.set((s) => {
    const { [agent]: was, ...rest } = s;
    if (was && JSON.stringify(was) === JSON.stringify(now)) return s;
    return Object.fromEntries([...Object.entries(rest).slice(-LOOKED_MAX), [agent, now]]);
  });
export const forgetLook = (agent: string) => looked.set((s) => (s[agent] ? Object.fromEntries(Object.entries(s).filter(([id]) => id !== agent)) : s));
