// Motion and moments of joy (S82), the parts that decide rather than draw:
// the shared timings, the Reduce Motion switch, each moment's trigger and the
// rule that a moment happens once per event (and the loud ones at most once
// in a while), and the tween's arithmetic. Free of React Native, so the tests
// run under Node; lib/motion.ts and components/Motion.tsx do the drawing.
import { BOUNCY, SPRINGS, spring, type Spring } from "@shared/nebula/motion";

/** How long things take, in ms. Short, so motion reads as speed, not delay:
 *  a press lands at once (as on the desktop), a pick or a count in 150–220,
 *  a sheet in 300 at most. */
export const DUR = { press: 0, quick: 150, base: 220, slow: 300, burst: 650 } as const;

/** A spring of the app's (@shared/nebula/motion, the desktop's tokens) as
 *  Animated.spring takes it: stiffness (2π/d)², damping 4π(1 − b)/d, mass 1. */
export const rnSpring = (s: Spring) => ({ stiffness: s.stiffness, damping: s.damping, mass: 1 });

/** Springs for Animated.spring, Apple's duration and bounce, on the same
 *  roles as the desktop's --t-* tokens. */
export const SPRING = {
  /** Back from a press: micro (smooth 0.2), no wobble. */
  release: rnSpring(SPRINGS.micro),
  /** A picked option or a count landing: the once-off bounce (bouncy 0.3). */
  pop: rnSpring(spring(0.3, BOUNCY)),
  /** A sheet or a toast arriving: the view spring (smooth 0.35). */
  sheet: rnSpring(SPRINGS.view),
  /** Something small moving, a row closing up: ui (snappy 0.3). */
  ui: rnSpring(SPRINGS.ui),
  /** A drag let go: gesture (snappy 0.4), with the finger's velocity. */
  gesture: rnSpring(SPRINGS.gesture),
  /** A drag let go with a fling: bouncy 0.4. */
  flung: rnSpring(SPRINGS.flung),
} as const;

/** Animated.spring's starting velocity from a PanResponder release: its
 *  vx and vy are points per ms; the spring wants points per second. */
export const releaseVelocity = (v: number) => v * 1000;

/** Where a sheet sits for a finger that has put it `at` points below its
 *  place: down it follows; up it gives a little and no more. */
export function sheetAt(at: number): number {
  "worklet";
  return at > 0 ? at : at * 0.2;
}

/** Whether letting go of a sheet `at` points down, at `vy` points per ms,
 *  closes it: a third of the way, or flung. Pushed back up, it stays. */
export function sheetGoes(at: number, vy: number, tall: number): boolean {
  "worklet";
  return at > 0 && (vy > 0.6 || (at > tall * 0.3 && vy > -0.2));
}

/** How far a pressed button shrinks, and a picked option grows. */
export const PRESS_SCALE = 0.97;
export const POP_SCALE = 1.07;

// ---- Reduce Motion -----------------------------------------------------

/** Where Reduce Motion is read: React Native's AccessibilityInfo (on the web
 *  build, prefers-reduced-motion). */
export interface MotionSource {
  isReduceMotionEnabled(): Promise<boolean>;
  addEventListener(event: "reduceMotionChanged", fn: (on: boolean) => void): { remove(): void } | undefined;
}

/** iOS's Reduce Motion, followed as it changes. Until it's read, motion is
 *  held off, so nothing slides in the moment before the answer comes back. */
export class ReduceMotion {
  private on = true;
  private subs = new Set<() => void>();
  private sub: { remove(): void } | undefined;

  constructor(src: MotionSource) {
    this.sub = src.addEventListener("reduceMotionChanged", (on) => this.set(on));
    src.isReduceMotionEnabled().then(
      (on) => this.set(on),
      () => this.set(false),
    );
  }

  private set(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.subs.forEach((f) => f());
  }

  /** Whether everything should hold still now. */
  still = () => this.on;

  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  };

  stop() {
    this.sub?.remove();
  }
}

/** An animation's length under the switch: none while motion is reduced. */
export const motionMs = (ms: number, still: boolean) => (still ? 0 : ms);

// ---- Once per event ----------------------------------------------------

/** Each moment once per event: the same key never fires twice in a run, and
 *  a key given a gap fires again only after it. Times are passed in. */
export class Once {
  private seen = new Map<string, number>();

  /** True the first time `key` is taken, then never again. */
  take(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.set(key, 0);
    return true;
  }

  /** True when `key` hasn't fired in the last `gap` ms (then it has). */
  every(key: string, now: number, gap: number): boolean {
    const last = this.seen.get(key);
    if (last !== undefined && now - last < gap) return false;
    this.seen.set(key, now);
    return true;
  }
}

/** All clear's burst and buzz go at most this often; the card itself shows
 *  each time. Answering a run of threads shouldn't be a run of confetti. */
export const ALL_CLEAR_GAP = 15 * 60_000;

// ---- All clear -----------------------------------------------------------

/** What Home knows about Needs you between renders. */
export interface ClearState {
  /** How many needed you last time; null before anything was counted. */
  last: number | null;
  /** The machines reached and loaded then (their ids, joined). */
  reached: string | null;
  /** It went to none while Home was behind another screen: say so when
   *  Home is back. */
  owed: boolean;
}

export const CLEAR_START: ClearState = { last: null, reached: null, owed: false };

/** One step of the All clear rule. It fires when Needs you goes from some to
 *  none: at once if Home is on screen, else when you come back to it (you
 *  answered the last one in its thread). A change in which machines are
 *  reached (one dropping out takes its threads off the list, one coming back
 *  brings them) only sets a new starting point, so neither that nor the
 *  first load is mistaken for you clearing them; with none reached nothing
 *  counts. */
export function stepClear(s: ClearState, now: { needs: number; reached: string; focused: boolean }): { state: ClearState; fire: boolean } {
  if (!now.reached) return { state: CLEAR_START, fire: false };
  if (now.reached !== s.reached) return { state: { last: now.needs, reached: now.reached, owed: false }, fire: false };
  const base = { reached: now.reached };
  if (now.needs > 0) return { state: { ...base, last: now.needs, owed: false }, fire: false };
  const cleared = s.owed || (s.last !== null && s.last > 0);
  if (!cleared) return { state: { ...base, last: 0, owed: false }, fire: false };
  if (!now.focused) return { state: { ...base, last: 0, owed: true }, fire: false };
  return { state: { ...base, last: 0, owed: false }, fire: true };
}

// ---- Paired --------------------------------------------------------------

/** Machines paired since the app first saw its list (`before` null: it's
 *  only now seeing it, so none are new). */
export function newlyPaired(before: readonly string[] | null, now: readonly string[]): string[] {
  if (before === null) return [];
  const had = new Set(before);
  return now.filter((id) => !had.has(id));
}

// ---- Merged --------------------------------------------------------------

/** A lead's task card moved to Merged while you watched: it was seen on an
 *  earlier step first. A card that opens already merged is history. */
export const justMerged = (before: number | null, now: { step: number; tone: string }) => before !== null && before < 3 && now.step === 3 && now.tone === "done";

// ---- Started -------------------------------------------------------------

const started = new Set<string>();

/** New task started this thread (`hostId/id`): its reader gives it a pulse. */
export const markStarted = (key: string) => void started.add(key);

/** Whether the thread was just started from here, still owed its pulse. */
export const isStarted = (key: string) => started.has(key);

/** It had its pulse: true the once it's taken. (Taken once the reader is on
 *  screen, not while it renders, since a render can be thrown away.) */
export const takeStarted = (key: string) => started.delete(key);

// ---- Tweens --------------------------------------------------------------

/** How long a number's tween takes: quick for a small change, never past
 *  DUR.slow, none when it isn't moving or motion is reduced. */
export function tweenMs(from: number, to: number, still: boolean): number {
  if (still || from === to || !Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.min(DUR.slow, DUR.quick + Math.abs(to - from) * 3);
}

// ---- What a status change says, once -----------------------------------

/** Each thread's status by `host/thread`, for the machines that are online
 *  now only: one offline (asleep, reconnecting) is left out, so when it
 *  comes back its threads are new to the comparison and say nothing, however
 *  much changed while it was away. */
export function threadStatuses(hosts: Iterable<{ id: string; online: boolean; agents: Iterable<{ id: string; status: string }> }>): Map<string, string> {
  const out = new Map<string, string>();
  for (const h of hosts) if (h.online) for (const a of h.agents) out.set(`${h.id}/${a.id}`, a.status);
  return out;
}

/** The haptic a batch of status changes earns, one for the batch however
 *  many threads moved: one starting to wait on you warns; else one
 *  finishing a turn says done. `before` and `after` are status by thread
 *  key; a thread new to `after` (a snapshot, a reconnect) says nothing, nor
 *  does `shown` finishing (the thread on screen: its reply landing is felt
 *  there, useArrival.ts). */
export function statusHaptic(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, shown: string | null = null): "warn" | "ok" | null {
  let done = false;
  for (const [key, now] of after) {
    const was = before.get(key);
    if (was === undefined || was === now) continue;
    // The thread on screen shows its own question and reply: not felt twice.
    if (key === shown) continue;
    if (now === "needs_feedback") return "warn";
    if (now === "finished" && was === "running") done = true;
  }
  return done ? "ok" : null;
}
