// The open board: things lie where they were put, on a surface you pan and
// zoom. What arrives never moves the view or another thing; when it lands out
// of sight, a marker at that edge says so and takes you there and back.
import { createContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { edgeOf, empty, fit, opening, place, putAway, readBoard, shapeOf, tidy, viewOf, zoom, type Board, type Box, type Camera, type Edge, type Point, type Size } from "../nebula/openBoard";
import { PreviewCard, PreviewEdge, type Preview } from "./FluidPreviews";
import "./fluidSpace.css";

/** Whether what's drawn in an item can be seen: false out of view, and under what you opened. */
export const InView = createContext(true);

export interface SpaceItem {
  key: string;
  title: string;
  /** What kind of thing it is, said before its name. */
  kind: string;
  body: ReactNode;
  /** Lies on the board as it is, without a sheet under it. */
  loose?: boolean;
  flag?: "new" | "needs";
  /** Named in what you're saying, even while new or waiting on you. */
  lit?: boolean;
  open: () => void;
  /** Choose it to compare. */
  pick?: { on: boolean; toggle: () => void };
  /** The one it was compared with, to see both again. */
  beside?: { title: string; open: () => void };
}
type Grab = { pointer: number; key: string; size?: boolean; from: Point; was: Box; now?: Box };

const name = (scope: string) => "observatory.fluid.board." + scope;
const boards = new Map<string, Board>();
function load(scope: string) {
  try {
    return boards.get(scope) ?? readBoard(localStorage.getItem(name(scope)));
  } catch {
    return empty();
  }
}

/** The board of `scope`, saved a moment after it was last changed. */
export function useBoard(scope: string) {
  const [board, set] = useState(() => load(scope));
  const view = useRef<Box | null>(null);
  const shape = useRef(0.66);
  const late = useRef<ReturnType<typeof setTimeout>>(undefined);
  function change(to: (was: Board) => Board) {
    set((was) => {
      const next = to(was);
      if (next !== was) boards.set(scope, next);
      return next;
    });
  }
  useEffect(() => {
    if (!boards.has(scope)) return;
    const save = () => {
      late.current = undefined;
      try {
        localStorage.setItem(name(scope), JSON.stringify(board));
      } catch {
        /* Until the app closes. */
      }
    };
    clearTimeout(late.current);
    late.current = setTimeout(save, 250);
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, [scope, board]);
  return { board, change, view, shape };
}

const ARROW = { left: "←", right: "→", top: "↑", bottom: "↓" };
const STEP: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };

interface Props extends ReturnType<typeof useBoard> {
  items: SpaceItem[];
  /** Offered, and not on it yet. */
  previews?: Preview[];
  /** You've been at this one: it isn't news any more. */
  noticed: (key: string) => void;
  /** Something is open over it. */
  under: boolean;
  foot: ReactNode;
}

export function FluidSpace({ board, change, view, shape, items, previews = [], noticed, under, foot }: Props) {
  const field = useRef<HTMLDivElement>(null);
  const [size, measure] = useState<Size>({ w: 0, h: 0 });
  const [grab, hold] = useState<Grab>();
  const [glide, glideTo] = useState(false);
  const [before, remember] = useState<Camera>();
  const [undo, offer] = useState<{ say: string; to: Board }>();
  const dragged = useRef(false);
  useLayoutEffect(() => {
    const el = field.current!;
    const read = () => {
      const now = { w: el.clientWidth, h: el.clientHeight };
      // Known to what lays things out in this same commit.
      shape.current = shapeOf(now);
      measure(now);
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const here = items.filter((i) => board.at[i.key]);
  const cam = board.cam ?? opening((board.first ?? Object.keys(board.at)).flatMap((k) => (here.some((i) => i.key === k) ? board.at[k] : [])), size);
  const seen = viewOf(cam, size);
  view.current = size.w ? seen : null;

  /** What you change keeps the view as it is from then on. */
  const yours = (to: (b: Board) => Board) => change((b) => { const next = to(b); return next === b ? b : { ...next, cam: next.cam ?? cam }; });
  const look = (to: Camera, slowly = false) => {
    glideTo(slowly);
    change((b) => ({ ...b, cam: to }));
  };
  function visit(box: Box) {
    if (!before) remember(cam);
    look({ x: box.x + box.w / 2, y: box.y + box.h / 2, z: cam.z }, true);
  }
  const live = useRef({ cam, look });
  live.current = { cam, look };
  useEffect(() => {
    const el = field.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { cam, look } = live.current;
      const r = el.getBoundingClientRect();
      remember(undefined);
      if (e.ctrlKey || e.metaKey) look(zoom(cam, Math.exp(-e.deltaY * 0.01), { x: e.clientX - r.x - r.width / 2, y: e.clientY - r.y - r.height / 2 }));
      else look({ ...cam, x: cam.x + e.deltaX / cam.z, y: cam.y + e.deltaY / cam.z });
    };
    // React's own listener can't keep the page from scrolling.
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  function take(e: PointerEvent<HTMLElement>, key: string, sized = false) {
    if (e.button !== 0 || !e.isPrimary) return;
    e.stopPropagation();
    dragged.current = false;
    glideTo(false);
    if (key && board.at[key].pin) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    hold({ pointer: e.pointerId, key, size: sized, from: { x: e.clientX, y: e.clientY }, was: key ? board.at[key] : { ...cam, w: 0, h: 0 } });
  }
  function moved(e: PointerEvent): Grab | undefined {
    if (!grab || grab.pointer !== e.pointerId) return;
    const dx = e.clientX - grab.from.x, dy = e.clientY - grab.from.y;
    if (!grab.now && Math.hypot(dx, dy) < 5) return;
    const { was } = grab, x = dx / cam.z, y = dy / cam.z;
    const now = grab.size ? { ...was, w: Math.max(120, Math.min(900, was.w + x)), h: Math.max(80, Math.min(900, was.h + y)) }
      : grab.key ? { ...was, x: was.x + x, y: was.y + y } : { ...was, x: was.x - x, y: was.y - y };
    return { ...grab, now };
  }
  const drag = {
    onPointerMove(e: PointerEvent) {
      const next = moved(e);
      if (!next?.now) return;
      dragged.current = true;
      hold(next);
      if (!next.key) {
        remember(undefined);
        look({ x: next.now.x, y: next.now.y, z: cam.z });
      }
    },
    onPointerUp(e: PointerEvent) {
      const last = moved(e);
      hold(undefined);
      if (last?.now && last.key) {
        noticed(last.key);
        yours((b) => place(b, last.key, { x: Math.round(last.now!.x), y: Math.round(last.now!.y), w: Math.round(last.now!.w), h: Math.round(last.now!.h) }));
      }
    },
    onPointerCancel: () => hold(undefined),
    onLostPointerCapture: () => hold(undefined),
  };
  function away(item: SpaceItem) {
    offer({ say: "Put away “" + item.title + "”", to: board });
    yours((b) => putAway(b, item.key));
    field.current?.focus({ preventScroll: true });
  }
  function keys(e: KeyboardEvent, item: SpaceItem) {
    const step = STEP[e.key];
    const spot = board.at[item.key];
    if (spot.pin) return;
    if (step && e.shiftKey) {
      e.preventDefault();
      yours((b) => place(b, item.key, { x: spot.x + step.x * 24, y: spot.y + step.y * 24 }));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      away(item);
    }
  }
  const edges = new Map<Edge, SpaceItem[]>();
  if (size.w) for (const i of here) {
    if (!i.flag && !i.lit) continue;
    const edge = edgeOf(board.at[i.key], seen, i.lit || i.flag === "new" ? "whole" : "part");
    if (edge) {
      const there = edges.get(edge) ?? [];
      if (i.lit && !there[0]?.lit) there.unshift(i);
      else there.push(i);
      edges.set(edge, there);
    }
  }
  const offered = previews.length ? previews.map((p) => p.box).reduce((a, b) => {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  }) : undefined;
  const beyond = size.w ? previews.filter((p) => edgeOf(p.box, seen)) : [];
  const toOffered = beyond.length ? edgeOf(beyond[0].box, seen) : null;
  const plane = { transform: `translate(${size.w / 2}px,${size.h / 2}px) scale(${cam.z}) translate(${-cam.x}px,${-cam.y}px)`, "--z": cam.z } as CSSProperties;
  return (
    <div className="fo" inert={under} data-under={under || undefined}>
      <div className="fo-field" ref={field} tabIndex={0} role="group" aria-label="Board" data-grab={(grab && !grab.key) || undefined}
        onPointerDown={(e) => take(e, "")} {...drag}
        onKeyDown={(e) => {
          const step = STEP[e.key];
          if (!step || e.target !== e.currentTarget) return;
          e.preventDefault();
          look({ ...cam, x: cam.x + (step.x * 90) / cam.z, y: cam.y + (step.y * 90) / cam.z });
        }}>
        <div className="fo-plane" style={plane} data-glide={glide || undefined}>
          {size.w > 0 && here.map((item) => {
            const held = grab?.key === item.key && grab.now;
            const spot = held || board.at[item.key];
            const { pin } = board.at[item.key];
            return (
              <div className="fo-item" key={item.key} data-key={item.key} data-loose={item.loose || undefined} data-flag={item.lit ? "lit" : item.flag} data-held={!!held || undefined}
                style={{ width: spot.w, height: spot.h, transform: `translate(${spot.x}px,${spot.y}px)` }}
                onPointerEnter={() => item.flag === "new" && noticed(item.key)}>
                <button type="button" className="fo-open" aria-label={item.kind + " · " + item.title} title={item.title}
                  onPointerDown={(e) => take(e, item.key)} {...drag} onKeyDown={(e) => keys(e, item)}
                  onFocus={(e) => { if (e.currentTarget.matches(":focus-visible") && edgeOf(board.at[item.key], seen)) visit(board.at[item.key]); }}
                  onClick={(e) => {
                    if (e.detail && dragged.current) return;
                    noticed(item.key);
                    item.open();
                  }}>
                  <InView.Provider value={!under && !edgeOf(board.at[item.key], seen)}>{item.body}</InView.Provider>
                </button>
                {item.flag === "new" && <i className="fo-new">New</i>}
                <span className="fo-tools" onPointerDown={(e) => e.stopPropagation()}>
                  {item.pick && <button type="button" aria-pressed={item.pick.on} aria-label={"Compare " + item.title} title="Put it side by side with another" onClick={item.pick.toggle}>Compare</button>}
                  <button type="button" aria-pressed={!!pin} title={pin ? "Let it move again" : "Hold it in this spot"} onClick={() => yours((b) => place(b, item.key, { pin: !pin }))}>{pin ? "Pinned" : "Pin"}</button>
                  {!pin && <button type="button" title="Off the board. It stays in Work." onClick={() => away(item)}>Put away</button>}
                </span>
                {item.beside && <button type="button" className="fo-pair" title="See both side by side" onPointerDown={(e) => e.stopPropagation()} onClick={item.beside.open}>Compare with {item.beside.title}</button>}
                {!pin && <span className="fo-size" aria-hidden="true" onPointerDown={(e) => take(e, item.key, true)} {...drag} />}
              </div>
            );
          })}
          {size.w > 0 && previews.map((p) => <PreviewCard key={p.key} p={p} z={cam.z} />)}
        </div>
        {!here.length && size.w > 0 && <p className="fo-empty">Plans, pictures and pages from this chat land here. Move them anywhere.</p>}
        {toOffered && offered && <PreviewEdge edge={toOffered} previews={beyond} go={() => {
          if (!before) remember(cam);
          // As close as now, unless both wouldn't fit.
          const to = fit([offered], size);
          look({ ...to, z: Math.min(cam.z, to.z) }, true);
        }} />}
        {[...edges].map(([edge, there]) => (
          <button type="button" className="fo-edge" key={edge} data-edge={edge} data-lit={there[0].lit || undefined} title={there.map((i) => i.title).join(", ")}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => { noticed(there[0].key); visit(board.at[there[0].key]); }}>
            {ARROW[edge]} {there[0].flag === "new" ? "New · " : there[0].flag === "needs" ? "Needs you · " : ""}{there[0].title}{there.length > 1 ? " +" + (there.length - 1) : ""}
          </button>
        ))}
      </div>
      <div className="fo-foot">
        <span className="fo-zoom">
          <button type="button" aria-label="Further away" onClick={() => look(zoom(cam, 0.8), true)}>−</button>
          <button type="button" title="Back to full size" onClick={() => look({ ...cam, z: 1 }, true)}>{Math.round(cam.z * 100)}%</button>
          <button type="button" aria-label="Closer" onClick={() => look(zoom(cam, 1.25), true)}>+</button>
        </span>
        <button type="button" title="Everything in view" onClick={() => { remember(undefined); look(fit(here.map((i) => board.at[i.key]), size), true); }}>Fit</button>
        <button type="button" title="Bring everything close together, but for what you pinned" onClick={() => {
          offer({ say: "Tidied", to: { ...board, cam } });
          glideTo(true);
          change((b) => {
            const next = tidy(b, here.map((i) => i.key), shapeOf(size));
            return { ...next, cam: fit(here.map((i) => next.at[i.key]), size) };
          });
        }}>Tidy up</button>
        {before && <button type="button" className="fo-back" onClick={() => { look(before, true); remember(undefined); }}>Back to where I was</button>}
        {undo && <span role="status">{undo.say} <button type="button" className="fo-back" onClick={() => { change(() => ({ ...undo.to, cam: undo.to.cam ?? cam })); offer(undefined); }}>Undo</button></span>}
        {foot}
      </div>
    </div>
  );
}
