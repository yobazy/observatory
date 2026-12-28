// The chat's glide (S111), as Duet's: when a row comes, goes or changes size,
// the rows around it don't jump but slide to their new place on the shared
// spring. FLIP: the glider keeps where each row was laid out. Whenever a
// change has laid out but isn't drawn yet (`play`, from a layout effect: the
// chat's on each of its renders, and a row's as it first mounts, since the
// list adds rows in renders of its own), each row that moved is put back
// where it was and let go on the spring. Scrolling only notes the new places
// (`rebase`); a drag leaves them to finish. Rows off screen don't move.
// Places are measured from the foot of what the list holds (`base`, a mark
// after the newest row), so neither a scroll nor the keyboard, the reply box
// growing a line or the screen sliding in moves a row, and nothing is
// measured as you scroll: only rows that moved within the list glide. A move longer than JUMP of the screen just takes its place.
// A row that's new comes up with the one over it as it fades in, so nothing
// passes over anything; one that comes in its own way (`own`: your message
// out of the box, a reply out of the waiting bubble) takes its place at once,
// and the rows over it clear it in the time it takes to come (`own`, in ms),
// on the same curve: on their own slower spring they'd still be over it.
// Under Reduce Motion rows simply take their place. JS only: React Native's
// Animated, read with getBoundingClientRect (the new architecture's
// synchronous layout, and the DOM's on the web).
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useReducer, useRef, type ReactNode } from "react";
import { Animated, Dimensions, View } from "react-native";
import { MORPH_MS, SPRING } from "@shared/nebula/motion";
import { followOffsets, glideOffsets, offsetNow, onceShown, springConfig, springEase, type Run } from "@/lib/glide";
import { native, useReduceMotion } from "@/lib/motion";

interface Box {
  getBoundingClientRect?(): { top: number; height: number };
}

/** The longest glide, as a share of the screen's height: past it a move
 *  reads as the chat jumping. */
export const JUMP = 0.3;

interface Row {
  node: Box | null;
  /** What stands over it in the row (the time), left out as it takes another's place. */
  above: Box | null;
  /** It comes in its own way, in this long (ms). */
  own: number | null;
  /** Its glide, and what holds the row off it: together they're where it's
   *  drawn. The hold is plain style, on screen with the layout it's for, and
   *  `y` is only ever sent on from where it is: set, it reaches iOS before
   *  the layout or after it, and the row shows a frame out of place. */
  y: Animated.Value;
  hold: number;
  o: Animated.Value;
  run: Run | null;
  /** Draws it again, where it's on screen, with its hold. */
  draw: (() => void) | null;
  /** What to set going once that's drawn. */
  starts: (() => void)[];
  /** Where it was laid out last, its glide left out, and how tall. */
  top: number | null;
  height: number;
}

export interface Glider {
  /** After a change lays out: glide each row that moved from where it was. */
  play(): void;
  /** `play`, once, when what's being drawn now is all in: every row that
   *  comes asks, and one look at them does for all. */
  soon(): void;
  /** Looks before what's just been laid out is shown (GlidePlayer); without
   *  it, in the next microtask. */
  wake: (() => void) | null;
  /** Note where the rows are now without moving them. */
  rebase(): void;
  /** Row `id`, new, takes the place of row `was`, going (your message on
   *  its way, replaced by the thread's own copy): it glides from there. */
  alias(id: string, was: string): void;
  row(id: string): Row;
  drop(id: string): void;
  /** The list's frame: what of it shows. */
  frame(node: Box | null): void;
  /** The mark at the foot of what it holds, which rows are measured from;
   *  the frame's foot without one. */
  base(node: Box | null): void;
}

const rectOf = (n: Box | null) => (n && typeof n.getBoundingClientRect === "function" ? n.getBoundingClientRect() : null);

const EASE = springEase();

/** One chat's rows and their glides. `still`: Reduce Motion, nothing glides.
 *  A row's node is laid out where it belongs: its glide is on a view inside. */
export function makeGlider(still: () => boolean, now: () => number = Date.now): Glider {
  const rows = new Map<string, Row>();
  const aliases = new Map<string, string>();
  let frameNode: Box | null = null;
  let baseNode: Box | null = null;
  let asked = false;
  const gone = new Set<string>();
  // The frame's foot on screen and what of it shows, in the same terms as
  // the rows: the screen's own when there's no frame.
  const reference = () => {
    const f = rectOf(frameNode);
    const screen = Dimensions.get("window").height;
    if (!f) return { foot: 0, view: { top: 0, bottom: screen }, screen };
    const b = rectOf(baseNode);
    const foot = b ? b.top + b.height : f.top + f.height;
    return { foot, view: { top: f.top - foot, bottom: f.top + f.height - foot }, screen };
  };
  const laid = (r: Row, foot: number) => {
    const rect = rectOf(r.node);
    return rect ? { top: rect.top - foot, height: rect.height } : null;
  };
  const rebase = () => {
    const { foot } = reference();
    for (const r of rows.values()) {
      const is = laid(r, foot);
      if (is) [r.top, r.height] = [is.top, is.height];
    }
  };
  const go = (r: Row) => {
    if (r.draw) r.draw();
    else for (const start of r.starts.splice(0)) start();
  };
  const glider: Glider = {
    wake: null,
    soon() {
      if (glider.wake) return glider.wake();
      if (asked) return;
      asked = true;
      queueMicrotask(() => {
        asked = false;
        glider.play();
      });
    },
    play() {
      if (still()) return rebase();
      const at = now();
      const { foot, view, screen } = reference();
      const before = new Map<string, number>();
      const after = new Map<string, { top: number; height: number }>();
      const runs = new Map<string, Run>();
      const come: string[] = [];
      let ms: number | undefined;
      for (const [id, r] of rows) {
        const is = laid(r, foot);
        const was = aliases.get(id);
        const old = r.top === null && was !== undefined ? rows.get(was) : undefined;
        // Its bubble where the row it replaces had it, whatever's over or under either.
        if (old && old.top !== null && is) before.set(id, old.top - (rectOf(r.above)?.height ?? 0));
        else if (r.top === null && is && r.own) ms = Math.max(ms ?? 0, r.own);
        else if (r.top === null && is) come.push(id);
        if (r.top !== null) before.set(id, r.top);
        if (is) after.set(id, is);
        // Still on its way there itself: the new one goes on from where it had got to.
        const run = r.run ?? (is && old?.top != null ? old.run : null);
        if (run) runs.set(id, run);
        // A row between mounts (the list redrawing its cell) keeps where it was.
        if (is) [r.top, r.height] = [is.top, is.height];
        if (is) aliases.delete(id);
      }
      for (const id of gone) if (!rows.get(id)?.node) rows.delete(id);
      gone.clear();
      const moves = glideOffsets(before, after, view, at, runs, screen * JUMP);
      const follow = followOffsets(come, after, moves);
      const glides = new Map([...moves, ...follow]);
      for (const [id, from] of follow) {
        moves.set(id, from);
        const r = rows.get(id)!;
        const o = (r.o = new Animated.Value(0));
        // Once it's clear of a reply coming with it, or of a row under it that
        // doesn't move as far (the dots), which it starts out over.
        const under = [...after].some(([other, a]) => a.top > after.get(id)!.top && Math.abs((glides.get(other) ?? 0) - from) > 1);
        r.starts.push(() => Animated.timing(o, { toValue: 1, duration: MORPH_MS, delay: ms ? ms / 3 : under ? MORPH_MS / 2 : 0, useNativeDriver: native }).start());
      }
      for (const [id, from] of moves) {
        const r = rows.get(id)!;
        // Where `y` has got to: what's left of its last run, over where that ends.
        r.hold = from - ((r.run ? offsetNow(r.run, at) : 0) - r.hold);
        r.run = ms ? { from, at, ms } : { from, at };
        const glide = ms
          ? Animated.timing(r.y, { toValue: -r.hold, duration: ms, easing: EASE, useNativeDriver: native })
          : Animated.spring(r.y, { toValue: -r.hold, ...springConfig(SPRING.omega), useNativeDriver: native });
        r.starts.push(() =>
          glide.start(({ finished }) => {
            if (finished && r.run?.at === at) r.run = null;
          }),
        );
        go(r);
      }
    },
    rebase,
    alias(id, was) {
      aliases.set(id, was);
    },
    row(id) {
      let r = rows.get(id);
      if (!r) rows.set(id, (r = { node: null, above: null, own: null, y: new Animated.Value(0), hold: 0, o: new Animated.Value(1), run: null, draw: null, starts: [], top: null, height: 0 }));
      return r;
    },
    frame(node) {
      frameNode = node;
    },
    base(node) {
      baseNode = node;
    },
    drop(id) {
      // Only once nothing shows it (a cell drawn anew goes on with the same
      // row), and after the next look, where another may take its place.
      gone.add(id);
    },
  };
  return glider;
}

const Ctx = createContext<Glider | null>(null);

/** The chat's glider, played once each of its renders has laid out. `held`:
 *  you're reading back, where the list keeps your place itself (readBack.tsx),
 *  so the rows only note theirs. */
export function useGlide(held?: { readonly current: boolean }): { glider: Glider; Provider: typeof Ctx.Provider } {
  const still = useReduceMotion();
  const stillRef = useRef(still);
  stillRef.current = still;
  const glider = useRef<Glider | null>(null);
  glider.current ??= makeGlider(() => stillRef.current || !!held?.current);
  useLayoutEffect(() => glider.current!.soon());
  return { glider: glider.current, Provider: Ctx.Provider };
}

/** Looks at the rows once all of a change is laid out, and before it's
 *  shown: what it starts is drawn with it. Goes last in the chat. */
export function GlidePlayer() {
  const glider = useContext(Ctx);
  const [n, look] = useReducer((x: number) => x + 1, 0);
  useLayoutEffect(() => {
    if (!glider) return;
    glider.wake = look;
    return () => void (glider.wake = null);
  }, [glider]);
  useLayoutEffect(() => glider?.play(), [glider, n]);
  return null;
}

/** The mark rows are measured from: last in the list's foot. */
export function GlideBase() {
  const glider = useContext(Ctx);
  const at = useCallback((n: unknown) => glider?.base(n as Box | null), [glider]);
  // Never flattened away: it's there to be measured.
  return <View ref={at} collapsable={false} style={BASE} />;
}

const BASE = { height: 0 };

/** A row of the chat that glides to its new place. */
export function GlideRow({ id, above, own = null, children }: { id: string; /** What stands over it: the time. */ above?: ReactNode; /** It comes in its own way, in this long (ms). */ own?: number | null; children: ReactNode }) {
  const glider = useContext(Ctx);
  const still = useReduceMotion();
  const r = glider?.row(id);
  if (r) r.own = own;
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    if (!r) return;
    r.draw = draw;
    return () => {
      if (r.draw === draw) r.draw = null;
    };
  }, [r]);
  useLayoutEffect(() => {
    const starts = r?.starts.splice(0);
    if (starts?.length) onceShown(() => starts.forEach((start) => start()));
  });
  // The list may add a row in a render of its own: the rest make way for it.
  useLayoutEffect(() => glider?.soon(), [glider]);
  useEffect(() => () => glider?.drop(id), [glider, id]);
  // One ref for the row's life, so a redraw doesn't detach and attach it.
  const at = useCallback((n: unknown) => void (r && (r.node = n as Box | null)), [r]);
  const over = useCallback((n: unknown) => void (r && (r.above = n as Box | null)), [r]);
  const top = above ? (
    <View ref={over} collapsable={false}>
      {above}
    </View>
  ) : null;
  if (!r)
    return (
      <>
        {top}
        {children}
      </>
    );
  return (
    // Measured apart from what glides: on the phone a rect takes in whatever
    // glide React Native last drew the view with, which isn't where it is.
    <View ref={at} collapsable={false}>
      <View style={still ? null : { transform: [{ translateY: r.hold }] }}>
        <Animated.View style={still ? null : { opacity: r.o, transform: [{ translateY: r.y }] }}>
          {top}
          {children}
        </Animated.View>
      </View>
    </View>
  );
}
