// Dragging one of the band's views (Read, Terminal, Browser) onto a card
// (Canvas.tsx): pointer events rather than HTML drag and drop, which the
// app's window keeps for files dropped from Finder. A press that doesn't
// move is still a click.
import { useSyncExternalStore } from "react";
import type { CardView } from "../nebula/splits";

export interface ViewDrag {
  view: CardView;
  label: string;
  x: number;
  y: number;
}

let drag: ViewDrag | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
let dropTo: ((d: ViewDrag) => void) | null = null;

/** Where a drag lets go; the canvas on screen sets it. */
export function onViewDrop(fn: ((d: ViewDrag) => void) | null) {
  dropTo = fn;
}

export const useViewDrag = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => void listeners.delete(f);
    },
    () => drag,
  );

/** On a band tab's pointerdown: past 6px of movement it becomes a drag. */
export function startViewDrag(e: React.PointerEvent, view: CardView, label: string) {
  if (e.button !== 0 || e.pointerType === "touch") return;
  const sx = e.clientX;
  const sy = e.clientY;
  let moving = false;
  const move = (ev: PointerEvent) => {
    if (!moving && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
    moving = true;
    drag = { view, label, x: ev.clientX, y: ev.clientY };
    notify();
  };
  const end = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    const done = drag;
    drag = null;
    notify();
    if (!moving) return;
    // The click that ends a drag isn't a click on the tab.
    const swallow = (c: MouseEvent) => {
      c.stopPropagation();
      c.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    if (done && ev.type === "pointerup") dropTo?.(done);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}
