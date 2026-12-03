// The map's motion and its hover card (MapView): each lead's threads circle
// it, slower near the pointer, and the whole map eases to a stop while a star
// is hovered or held, with a card saying what that star is. The sums are in
// orbit.ts.
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { getState } from "../nebula/store";
import { toMapPoint, type Cluster, type Positions, type Star, type View } from "../nebula/map";
import { CARD, cardLine, cardPlace, orbitPace, orbits, orbitShifts, spinTarget, stepSpin, type Spin } from "../nebula/orbit";
import { findQuestion, readScreen } from "../nebula/screen";
import { activityLine } from "../nebula/board";
import { lastPrompt } from "../nebula/status";
import type { Agent } from "../nebula/types";

type Point = { x: number; y: number };

/** The window is behind another or hidden: the map holds still (as the plates do, #204). */
export function useAsleep(): boolean {
  const [asleep, setAsleep] = useState(() => document.hidden || !document.hasFocus());
  useEffect(() => {
    const check = () => setAsleep(document.hidden || !document.hasFocus());
    window.addEventListener("focus", check);
    window.addEventListener("blur", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("blur", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return asleep;
}

/** The system asks for less motion: the rings hold still. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const change = () => setReduced(mq.matches);
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, []);
  return reduced;
}

/** Where a line between two map points sits: at the first, as long as the
 *  gap, turned toward the second. */
export function edgeBox(a: Point, b: Point) {
  return {
    left: `${a.x}px`,
    top: `${a.y}px`,
    width: `${Math.hypot(b.x - a.x, b.y - a.y)}px`,
    transform: `rotate(${(Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI}deg)`,
  };
}

/** The rings turning. Frames are written straight to the stars and lines
 *  (through starRef and edgeRef), so the map's panel and its Reader don't
 *  render again each frame; a render places them where the last frame did.
 *  `still`: out of focus or less motion asked, so nothing turns. */
export function useOrbit(o: {
  stars: readonly Star[];
  starById: ReadonlyMap<string, Star>;
  clusters: readonly Cluster[];
  saved: Readonly<Positions>;
  drag: (Point & { id: string }) | null;
  held: boolean;
  still: boolean;
  view: RefObject<View>;
}) {
  const { starById, drag, held, still, view } = o;
  /** The pointer in viewport pixels, while it's over the map. */
  const pointer = useRef<Point | null>(null);
  const spins = useRef(new Map<string, Spin>());
  /** Each turning star's offset from its place, as of the last frame. */
  const shift = useRef(new Map<string, { dx: number; dy: number }>());
  const starEls = useRef(new Map<string, HTMLElement>());
  const edgeEls = useRef(new Map<string, { el: HTMLElement; from: string; to: string }>());
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const rings = useMemo(() => orbits(o.stars, o.clusters, o.saved), [o.stars, o.clusters, o.saved]);

  useEffect(() => {
    let timer = 0;
    let frame = 0;
    let last = performance.now();
    const at = (id: string): Point | undefined => {
      const g = dragRef.current;
      if (g && g.id === id) return g;
      const s = starById.get(id);
      const d = s && shift.current.get(id);
      return d ? { x: s.x + d.dx, y: s.y + d.dy } : s;
    };
    const place = () => {
      shift.current = orbitShifts(rings, starById, (lead) => spins.current.get(lead)?.angle ?? 0);
      for (const [id, el] of starEls.current) {
        const d = shift.current.get(id);
        el.style.translate = d && dragRef.current?.id !== id ? `${d.dx}px ${d.dy}px` : "";
      }
      for (const { el, from, to } of edgeEls.current.values()) {
        const a = at(from);
        const b = at(to);
        if (a && b) Object.assign(el.style, edgeBox(a, b));
      }
    };
    const go = (fps: number) => {
      if (!fps) return;
      timer = window.setTimeout(() => {
        timer = 0;
        frame = requestAnimationFrame(tick);
      }, 1000 / fps - 8);
    };
    const tick = (now: number) => {
      frame = 0;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const v = view.current;
      const p = pointer.current && toMapPoint(v, pointer.current.x, pointer.current.y);
      const moving = rings.map((r) => {
        const s = spins.current.get(r.lead) ?? { angle: 0, speed: 0 };
        const target = spinTarget(
          r.ids.flatMap((id) => at(id) ?? []),
          p,
          v.k,
          held,
        );
        const next = stepSpin(s, target, dt, r.omega);
        spins.current.set(r.lead, next);
        return { speed: next.speed, target };
      });
      place();
      go(orbitPace(moving, still));
    };
    place();
    if (!still && rings.length) frame = requestAnimationFrame(tick);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [rings, starById, held, still, view]);

  const shiftOf = (id: string) => (drag?.id === id ? undefined : shift.current.get(id));
  return {
    /** Where a star is now: held in a drag, turned on its ring, or at its place. */
    pos: (id: string): Point | undefined => {
      if (drag && drag.id === id) return drag;
      const s = starById.get(id);
      const d = s && shift.current.get(id);
      return d ? { x: s.x + d.dx, y: s.y + d.dy } : s;
    },
    /** A star's turn as a CSS translate, on top of its laid-out left and top. */
    translate: (id: string) => {
      const d = shiftOf(id);
      return d ? `${d.dx}px ${d.dy}px` : undefined;
    },
    starRef: (id: string) => (el: HTMLElement | null) => {
      if (el) starEls.current.set(id, el);
      else starEls.current.delete(id);
    },
    edgeRef: (key: string, from: string, to: string) => (el: HTMLElement | null) => {
      if (el) edgeEls.current.set(key, { el, from, to });
      else edgeEls.current.delete(key);
    },
    /** The pointer moved to `p` (viewport pixels), or left the map. */
    pointerAt: (p: Point | null) => void (pointer.current = p),
  };
}

/** Where the hover card goes in the viewport, beside the star at `p`. */
export function cardAt(p: Point, kind: Star["kind"], v: View, box: { w: number; h: number }, dotScale: number): React.CSSProperties {
  const r = ((kind === "top" ? 26 : kind === "lead" ? 20 : 12) * dotScale * v.k) / 2 + 12;
  return { ...cardPlace(p.x * v.k + v.x, p.y * v.k + v.y, r, box), width: CARD.w };
}

/** The last line read off each agent's screen, so its card shows it at once
 *  the next time. */
const lineCache = new Map<string, { screen: string | null; ask: string | null }>();

/** What the star under the pointer is: its name, state, what it's doing now
 *  and who it answers to. */
export function HoverCard({
  star,
  agent,
  label,
  where,
  who,
  style,
}: {
  star: Star;
  agent: Agent | undefined;
  label: string;
  where: string;
  who: string | null;
  style: React.CSSProperties;
}) {
  const [got, setGot] = useState(() => (agent ? lineCache.get(agent.id) : undefined));
  const id = agent?.id;
  const alive = !!agent?.alive;
  useEffect(() => {
    const a = id ? getState().agents[id] : undefined;
    if (!a || !alive) return;
    let live = true;
    // A moment's wait, so sweeping across the map doesn't read every screen on the way.
    const t = setTimeout(async () => {
      const lines = await readScreen(a).catch(() => null);
      if (!live || !lines) return;
      const next = { screen: activityLine(lines), ask: findQuestion(lines)?.prompt ?? null };
      lineCache.set(a.id, next);
      setGot(next);
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [id, alive]);
  const line = agent ? cardLine(star.state, { screen: got?.screen, ask: got?.ask, prompt: lastPrompt(agent) }) : null;
  return (
    <div id="map-card" role="tooltip" className={`map-card st-${star.state}${star.placeholder ? " is-placeholder" : ""}`} style={style}>
      <div className="map-card-head">
        <span className="map-card-dot" aria-hidden />
        <strong>{star.name}</strong>
        {!star.placeholder && <span className="map-card-state">{label}</span>}
      </div>
      <div className="map-card-where">{where}</div>
      {line && (
        <p className="map-card-line">
          <span>{line.label}</span> {line.text}
        </p>
      )}
      {who && <div className="map-card-who">{who}</div>}
    </div>
  );
}
