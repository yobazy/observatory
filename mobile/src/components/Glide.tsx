// The chat's glide (S111), as Duet's: when a row comes, goes or changes size,
// the rows around it don't jump but slide to their new place on the shared
// spring. FLIP: the glider keeps where each row was laid out. Whenever a
// change has laid out but isn't drawn yet (`play`, from a layout effect: the
// chat's on each of its renders, and a row's as it first mounts, since the
// list adds rows in renders of its own), each row that moved is put back
// where it was and let go on the spring. Scrolling only notes the new places
// (`rebase`); a drag stops whatever is gliding. Rows off screen don't move.
// Places are measured from the foot of the list's frame, where the newest
// row sits, so the keyboard coming or going, the reply box growing a line or
// the screen sliding in moves no row: only rows that moved within the list
// glide. A move longer than JUMP of the screen just takes its place.
// Under Reduce Motion rows simply take their place. JS only: React Native's
// Animated, read with getBoundingClientRect (the new architecture's
// synchronous layout, and the DOM's on the web).
import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Animated, Dimensions, type StyleProp, type ViewStyle } from "react-native";
import { SPRING } from "@shared/nebula/motion";
import { glideOffsets, offsetNow, springConfig, type Run } from "@/lib/glide";
import { native, useReduceMotion } from "@/lib/motion";

interface Box {
  getBoundingClientRect?(): { top: number; height: number };
}

/** The longest glide, as a share of the screen's height: past it a move
 *  reads as the chat jumping. */
export const JUMP = 0.3;

interface Row {
  node: Box | null;
  y: Animated.Value;
  run: Run | null;
  /** Where it was laid out last, its glide left out, and how tall. */
  top: number | null;
  height: number;
}

export interface Glider {
  /** After a change lays out: glide each row that moved from where it was. */
  play(): void;
  /** Note where the rows are now without moving them (the list scrolled). */
  rebase(): void;
  /** Stop every glide where it is (a drag on the list). */
  cancel(): void;
  /** Row `id`, new, takes the place of row `was`, going (your message on
   *  its way, replaced by the thread's own copy): it glides from there. */
  alias(id: string, was: string): void;
  row(id: string): Row;
  drop(id: string): void;
  /** The list's frame, whose foot rows are measured from. */
  frame(node: Box | null): void;
}

const rectOf = (n: Box | null) => (n && typeof n.getBoundingClientRect === "function" ? n.getBoundingClientRect() : null);

/** One chat's rows and their glides. `still`: Reduce Motion, nothing glides.
 *  `rectMoves`: a row's rect includes its glide (the DOM's does; the native
 *  driver's glide isn't in the layout React Native reads). */
export function makeGlider(still: () => boolean, now: () => number = Date.now, rectMoves = !native): Glider {
  const rows = new Map<string, Row>();
  const aliases = new Map<string, string>();
  let frameNode: Box | null = null;
  // The frame's foot on screen and what of it shows, in the same terms as
  // the rows: the screen's own when there's no frame.
  const reference = () => {
    const f = rectOf(frameNode);
    const screen = Dimensions.get("window").height;
    return f ? { foot: f.top + f.height, view: { top: -f.height, bottom: 0 }, screen } : { foot: 0, view: { top: 0, bottom: screen }, screen };
  };
  const laid = (r: Row, at: number, foot: number) => {
    const rect = rectOf(r.node);
    return rect ? { top: rect.top - foot - (rectMoves ? offsetNow(r.run, at) : 0), height: rect.height } : null;
  };
  const rebase = () => {
    const at = now();
    const { foot } = reference();
    for (const r of rows.values()) {
      const is = laid(r, at, foot);
      if (is) [r.top, r.height] = [is.top, is.height];
    }
  };
  return {
    play() {
      if (still()) return rebase();
      const at = now();
      const { foot, view, screen } = reference();
      const before = new Map<string, number>();
      const after = new Map<string, { top: number; height: number }>();
      const runs = new Map<string, Run>();
      for (const [id, r] of rows) {
        const is = laid(r, at, foot);
        const was = aliases.get(id);
        const old = r.top === null && was !== undefined ? rows.get(was) : undefined;
        // Bottom to bottom with the row it replaces.
        if (old && old.top !== null && is) before.set(id, old.top + old.height - is.height);
        if (r.top !== null) before.set(id, r.top);
        if (is) after.set(id, is);
        if (r.run) runs.set(id, r.run);
        // A row between mounts (the list redrawing its cell) keeps where it was.
        if (is) [r.top, r.height] = [is.top, is.height];
        if (is) aliases.delete(id);
      }
      const moves = glideOffsets(before, after, view, at, runs, screen * JUMP);
      for (const [id, from] of moves) {
        const r = rows.get(id)!;
        r.y.stopAnimation();
        r.y.setValue(from);
        r.run = { from, at };
        Animated.spring(r.y, { toValue: 0, ...springConfig(SPRING.omega), useNativeDriver: native }).start(({ finished }) => {
          if (finished && r.run?.at === at) r.run = null;
        });
      }
    },
    rebase,
    alias(id, was) {
      aliases.set(id, was);
    },
    cancel() {
      for (const r of rows.values()) {
        if (!r.run) continue;
        r.y.stopAnimation();
        r.y.setValue(0);
        r.run = null;
      }
      rebase();
    },
    row(id) {
      let r = rows.get(id);
      if (!r) rows.set(id, (r = { node: null, y: new Animated.Value(0), run: null, top: null, height: 0 }));
      return r;
    },
    frame(node) {
      frameNode = node;
    },
    drop(id) {
      // Only once nothing shows it: a cell drawn anew goes on with the same row.
      if (!rows.get(id)?.node) rows.delete(id);
    },
  };
}

const Ctx = createContext<Glider | null>(null);

/** The chat's glider, played once each of its renders has laid out. */
export function useGlide(): { glider: Glider; Provider: typeof Ctx.Provider } {
  const still = useReduceMotion();
  const stillRef = useRef(still);
  stillRef.current = still;
  const glider = useRef<Glider | null>(null);
  glider.current ??= makeGlider(() => stillRef.current);
  useLayoutEffect(() => glider.current!.play());
  return { glider: glider.current, Provider: Ctx.Provider };
}

/** A row of the chat that glides to its new place. */
export function GlideRow({ id, children, style }: { id: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const glider = useContext(Ctx);
  const still = useReduceMotion();
  const r = glider?.row(id);
  // The list may add a row in a render of its own: the rest make way for it.
  useLayoutEffect(() => glider?.play(), [glider]);
  useEffect(() => () => glider?.drop(id), [glider, id]);
  if (!r) return <>{children}</>;
  return (
    <Animated.View
      ref={(n: unknown) => {
        r.node = n as Box | null;
      }}
      style={[style, still ? null : { transform: [{ translateY: r.y }] }]}
    >
      {children}
    </Animated.View>
  );
}
