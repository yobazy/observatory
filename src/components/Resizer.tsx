import { useEffect, useState } from "react";
import { useSidebarPrefs } from "../nebula/sidebarLayout";
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";
import { T } from "../nebula/motion";
import { useRemembered } from "./SidebarChips";

/** A column width the user drags, remembered across launches. */
export interface ColumnSpec {
  key: string;
  label: string;
  initial: number;
  min: number;
  max: number;
}

export const SIDEBAR: ColumnSpec = { key: "sidebar", label: "Resize projects sidebar", initial: 252, min: 190, max: 420 };
/** The one-column sidebar, projects folding open to their tasks. */
export const RIVER: ColumnSpec = { key: "river", label: "Resize sidebar", initial: 320, min: 260, max: 560 };
/** The app rail at the window's left edge (AppRail.tsx), beside the list. */
export const RAIL_WIDTH = 40;
/** Room beside the rail for the traffic lights, which reach past it (appZoom.ts). */
export const LIGHTS_PAD = "var(--lights-past-rail, 30px)";
export const SESSIONS: ColumnSpec = { key: "sessions", label: "Resize tasks column", initial: 340, min: 280, max: 640 };
/** Not a column: the height of a turn's details above the terminal. */
export const TURN_STRIP: ColumnSpec = { key: "turnStrip", label: "Resize the turn's details", initial: 260, min: 96, max: 1200 };

/** Nor this: how tall the Active list may get. Until dragged it goes by the window (activeGroup.css). */
export const ACTIVE_ROWS: ColumnSpec = { key: "activeRows", label: "Resize the Active list", initial: 380, min: 90, max: 1200 };

const clamp = (spec: ColumnSpec, w: number) => Math.round(Math.min(spec.max, Math.max(spec.min, w)));
const storageKey = (spec: ColumnSpec) => `observatory.width.${spec.key}`;

/** The terminal never gets squeezed below this by the columns beside it. */
export const TERMINAL_MIN = 360;

export function useWindowWidth(): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}

/** The widths actually laid out: the remembered ones, shrunk (tasks column
 *  first) until the terminal keeps its minimum in a narrow window. A hidden
 *  column (null) takes no room and lays out at 0. */
export function fitColumns(sidebar: number | null, sessions: number | null, windowWidth: number): [number, number] {
  const room = windowWidth - TERMINAL_MIN;
  const side = sidebar === null ? 0 : Math.max(SIDEBAR.min, Math.min(sidebar, room - (sessions === null ? 0 : SESSIONS.min)));
  const sess = sessions === null ? 0 : Math.max(SESSIONS.min, Math.min(sessions, room - side));
  return [side, sess];
}

/** A panel's height once it's dragged; null leaves it to the stylesheet. */
export function usePanelHeight(spec: ColumnSpec): [number | null, (h: number | null) => void] {
  const [height, setHeight] = useRemembered<number | null>(storageKey(spec), (raw) => (Number(raw) ? clamp(spec, Number(raw)) : null), (h) => String(h ?? ""));
  return [height, (h) => setHeight(h === null ? null : clamp(spec, h))];
}

export function useColumnWidth(spec: ColumnSpec): [number, (w: number) => void] {
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey(spec)));
      if (saved) return clamp(spec, saved);
    } catch {
      // A remembered width is a convenience; start from the default.
    }
    return spec.initial;
  });
  useEffect(() => {
    try {
      localStorage.setItem(storageKey(spec), String(width));
    } catch {
      // Ignore: storage may be unavailable.
    }
  }, [spec, width]);
  return [width, (w) => setWidth(clamp(spec, w))];
}

/** The drag handle on a column's right edge, or with `rows` on a panel's
 *  bottom edge. Arrow keys nudge it, and a double-click puts it back. */
export function Resizer({
  spec,
  width,
  onWidth,
  rows = false,
  edge = "right",
  measure,
  onReset = () => onWidth(spec.initial),
}: {
  spec: ColumnSpec;
  width: number;
  onWidth: (w: number) => void;
  rows?: boolean;
  /** On a panel's left edge (the inspector), dragging left widens it. */
  edge?: "left" | "right";
  /** The size as laid out, when that can be less than `width`. */
  measure?: () => number | undefined;
  /** What a double-click does, when the default isn't one fixed size. */
  onReset?: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const busy = rows ? "is-resizing-rows" : "is-resizing";
  const dir = edge === "left" ? -1 : 1;

  return (
    <div
      className={`resizer${rows ? " is-rows" : ""}${edge === "left" ? " is-left" : ""}${dragging ? " is-dragging" : ""}`}
      role="separator"
      aria-orientation={rows ? "horizontal" : "vertical"}
      aria-label={spec.label}
      aria-valuenow={width}
      aria-valuemin={spec.min}
      aria-valuemax={spec.max}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        const at = (ev: { clientX: number; clientY: number }) => (rows ? ev.clientY : ev.clientX);
        const start = at(e);
        const startW = measure?.() ?? width;
        const el = e.currentTarget;
        // Capture keeps the release even when it lands outside the window;
        // the window listeners below cover a webview that refuses it.
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // Keep going on the window listeners alone.
        }
        document.body.classList.add(busy);
        setDragging(true);
        // On the window, so a drag that outruns the 8px handle — or crosses
        // the terminal's canvas — stays attached.
        const move = (ev: PointerEvent) => onWidth(startW + dir * (at(ev) - start));
        const up = () => {
          setDragging(false);
          document.body.classList.remove(busy);
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        const now = measure?.() ?? width;
        if (e.key === (rows ? "ArrowUp" : "ArrowLeft")) onWidth(now - dir * step);
        else if (e.key === (rows ? "ArrowDown" : "ArrowRight")) onWidth(now + dir * step);
        else if (e.key === "Home") onWidth(spec.min);
        else if (e.key === "End") onWidth(spec.max);
        else return;
        e.preventDefault();
      }}
    />
  );
}

/** A column hidden or shown, remembered across launches. */
export function useHidden(key: string): [boolean, (v: boolean | ((v: boolean) => boolean)) => void] {
  const storage = `observatory.hidden.${key}`;
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(storage) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(storage, hidden ? "1" : "0");
    } catch {
      // Ignore: storage may be unavailable.
    }
  }, [storage, hidden]);
  return [hidden, setHidden];
}

// ---- sliding a column shut or open ----

/** How long a column takes to slide, ms: --t-ui. */
export const SLIDE_MS = T.ui;
let slidingUntil = 0;
let slideTimer: number | undefined;

/** Whether a column is mid-slide. A terminal waits it out instead of
 *  resizing its session on every frame, and fits once at the end. */
export function isSliding(): boolean {
  return Date.now() < slidingUntil;
}

/** Let the next change to `app`'s column widths slide: call it just before
 *  hiding or showing a column. The grid takes its new widths at once, in
 *  one layout; then each column plays from where it stood back to where it
 *  is, on transforms (FLIP): the one going slides its contents away behind
 *  the rail, the one coming slides out from there, and the ones beside
 *  them move over. Afterwards terminals hear "observatory:slid" and fit,
 *  once, to where things landed. */
export function startSlide(app: HTMLElement | null) {
  if (!app) return;
  const still = reducedMotion();
  const cols = [...app.querySelectorAll<HTMLElement>(":scope > .column")];
  // Where each stands on screen now, a slide under way included, and how
  // far its contents have slid within it.
  const before = cols.map((c) => c.getBoundingClientRect());
  const slid = cols.map((c) => (c.firstElementChild ? new DOMMatrixReadOnly(getComputedStyle(c.firstElementChild).transform).m41 : 0));
  const ms = dur("ui");
  slidingUntil = Date.now() + ms + 40;
  app.classList.add("is-sliding");
  // The last column keeps its width while the others make room, laid out
  // past the window's edge, so no bare strip opens at the right; it takes
  // its new width once, at the end.
  const term = cols.findIndex((c) => c.classList.contains("column-terminal"));
  if (term >= 0) app.style.setProperty("--w-slide-keep", `${before[term].width}px`);
  // After the change has laid out, before it paints.
  requestAnimationFrame(() => {
    const easing = ease("snappy");
    cols.forEach((col, i) => {
      const was = before[i];
      const content = col.firstElementChild as HTMLElement | null;
      // A slide still under way (shut, then opened again) gives way, from
      // where it had got to.
      for (const anim of [...col.getAnimations(), ...(content?.getAnimations() ?? [])]) if (!(anim instanceof CSSAnimation)) anim.cancel();
      const now = col.getBoundingClientRect();
      if (still) {
        // Reduce motion: no slide; what changed fades in where it lands.
        if (Math.abs(was.width - now.width) >= 1 || Math.abs(was.left - now.left) >= 1)
          col.animate({ opacity: [0, 1] }, { duration: ms, easing });
      } else if (was.width > 1 && now.width <= 1 && content) {
        // Going: its contents slide away, the column already gone.
        content.animate([{ transform: `translateX(${slid[i]}px)` }, { transform: `translateX(${-was.width}px)` }], { duration: ms, easing, fill: "forwards" });
      } else if (was.width <= 1 && now.width > 1 && content) {
        // Coming: from behind the rail, or from where it was going back to.
        content.animate([{ transform: `translateX(${slid[i] || -now.width}px)` }, { transform: "none" }], { duration: ms, easing });
      } else if (Math.abs(was.left - now.left) >= 1) {
        col.animate([{ transform: `translateX(${was.left - now.left}px)` }, { transform: "none" }], { duration: ms, easing });
      }
    });
  });
  window.clearTimeout(slideTimer);
  slideTimer = window.setTimeout(() => {
    app.classList.remove("is-sliding");
    app.style.removeProperty("--w-slide-keep");
    slidingUntil = 0;
    window.dispatchEvent(new Event("observatory:slid"));
  }, ms + 40);
}

/** Whether a hidden column still has its contents: for as long as it
 *  slides shut, so there's something to see go. */
export function useMountedFor(hidden: boolean): boolean {
  const [mounted, setMounted] = useState(!hidden);
  useEffect(() => {
    if (!hidden) {
      setMounted(true);
      return;
    }
    const t = window.setTimeout(() => setMounted(false), isSliding() ? SLIDE_MS + 40 : 0);
    return () => window.clearTimeout(t);
  }, [hidden]);
  return mounted || !hidden;
}

/** The list column's width for the layout in use: the projects sidebar or
 *  the river, each saved on its own. */
export function useSidebarWidth() {
  const river = useSidebarPrefs().layout === "river";
  const [columnsW, setColumnsW] = useColumnWidth(SIDEBAR);
  const [riverW, setRiverW] = useColumnWidth(RIVER);
  return { river, sidebarW: river ? riverW : columnsW, setSidebarW: river ? setRiverW : setColumnsW };
}
