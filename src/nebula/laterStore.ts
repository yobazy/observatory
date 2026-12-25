// Decisions put off until a time (laterTimes.ts), kept over a restart, and
// the word that they're back: said once, wherever you are in the app.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { showCard } from "./answerSend";
import { useWaiting } from "./decisions";
import { Kept } from "./kept";
import { isBack, isOff, nextBack, readPutOffs, splitOff, type PutOff, type PutOffs } from "./laterTimes";
import { OWN_THREAD } from "./ownThread";
import { decisionKey, type Waiting } from "./waiting";
import { flash } from "./store";

const later = new Kept<PutOffs>("observatory.decisions.later", (raw) => readPutOffs(raw, Date.now()));
/** The longest a timer can be set for; it's set again after. */
const MOST_MS = 2_000_000_000;

export const putOff = (key: string, until: string, name: string) => later.set((s) => ({ ...s, [key]: { until, at: Date.now(), name } }));
export const bringBack = (key: string) =>
  later.set((s) => {
    if (!s[key]) return s;
    const { [key]: _, ...rest } = s;
    return rest;
  });

export interface Later {
  /** The time card `key` is off until; null when it isn't. */
  until: (key: string) => string | null;
  /** It was put off, and its time has come. */
  back: (key: string) => boolean;
}

/** What's put off now, drawn again as each one's time comes. */
export function useLater(): Later {
  const all = useSyncExternalStore(later.subscribe, later.get);
  const [, tick] = useState(0);
  const now = Date.now();
  const next = nextBack(all, now);
  useEffect(() => {
    if (next === null) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.min(Math.max(next - Date.now(), 0) + 50, MOST_MS));
    return () => clearTimeout(t);
  });
  return { until: (k) => (isOff(all[k], now) ? all[k].until : null), back: (k) => isBack(all[k], now) };
}

const keyOf = (w: Waiting) => decisionKey(w.agent.id, w);
/** Decisions' list without what's put off, which every count here goes by, and what is. */
export function useWaitingNow(): { now: Waiting[] | null; off: Waiting[] } {
  const list = useWaiting();
  // Drawn again as each one's time comes.
  useLater();
  const got = splitOff(list ?? [], keyOf, later.get(), Date.now());
  return { now: list && got.now, off: got.off };
}
/** "13 put off. ", for a count's tooltip. */
export const offWords = (n: number) => (n ? `${n} put off. ` : "");

const agentOf = (key: string) => key.slice(0, key.lastIndexOf(":"));

/** Says who's back, once each: those due now, and those that came due while the app was closed. */
function tell() {
  const all = later.get();
  const now = Date.now();
  const due = Object.entries(all).filter((e): e is [string, PutOff] => isBack(e[1], now) && !e[1].told);
  // One that isn't in the list has nothing to come back to: its thread is
  // gone or asks something else, or hasn't been read yet and is told of then.
  const real = due.filter(([k]) => stillAsked?.(k));
  if (!real.length) return;
  later.set((s) => ({ ...s, ...Object.fromEntries(real.map(([k, p]) => [k, { ...p, told: true as const }])) }));
  flash(real.length === 1 ? `Back from Later: ${real[0][1].name}` : `${real.length} decisions are back from Later`, 10_000, { label: "Show", run: () => showCard(agentOf(real[0][0])) });
}

let stillAsked: ((key: string) => boolean) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Mount once Decisions' list has been read; `asked` says whether a card is still in it. */
export function watchLater(asked: (key: string) => boolean) {
  const first = !stillAsked;
  stillAsked = asked;
  if (OWN_THREAD) return;
  if (!first) return tell();
  const arm = () => {
    tell();
    if (timer) clearTimeout(timer);
    const next = nextBack(later.get(), Date.now());
    timer = next === null ? null : setTimeout(arm, Math.min(next - Date.now() + 50, MOST_MS));
  };
  let set: PutOffs | null = null;
  later.subscribe(() => later.get() !== set && ((set = later.get()), arm()));
  arm();
}

/** watchLater, once Decisions' list is read. */
export function useLaterBack() {
  const list = useWaiting();
  const keys = useRef<ReadonlySet<string>>(new Set());
  keys.current = new Set((list ?? []).map(keyOf));
  const now = list && [...keys.current].join("\n");
  useEffect(() => {
    if (now !== null) watchLater((k) => keys.current.has(k));
  }, [now]);
}
