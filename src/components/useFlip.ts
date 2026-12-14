// Rows that move slide from where they were to where they are, so a
// re-sort reads as motion, not a jump (FLIP). Rows carry their key in a
// data attribute (`data-flip` unless told). Each slide is a WAAPI animation
// composited onto any still under way (as useGlide.ts does for the chat), so
// a second move mid-slide carries on from where the row is instead of
// starting over. Rows that join fade in from 4px above, a few at a time;
// rows that go fade and shrink a touch where they stood while the rest
// close up.
import { useLayoutEffect, useRef, type DependencyList, type RefObject } from "react";
import { T } from "../nebula/motion";
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";

/** Between rows joining together, and the most that wait their turn. */
const STAGGER_MS = 20;
const STAGGER_MAX = 6;

type Box = RefObject<HTMLElement | null> | (() => HTMLElement | null);
type Seen = { top: number; left: number; width: number; height: number; row: HTMLElement; folded: boolean };
/** More rows than this joining or leaving at once is the list being
 *  swapped (a filter, another tab), not rows coming and going: it cuts. */
const MASS = 8;

/** Watches `box`'s keyed rows after each render (or only when `deps`
 *  change). `enter` fades in rows that joined, after the first look;
 *  `exit` plays the going of rows that left. */
export function useFlip(
  box: Box,
  { attr = "flip", enter = false, exit = false, deps }: { attr?: string; enter?: boolean; exit?: boolean; deps?: DependencyList } = {},
) {
  const seen = useRef(new Map<string, Seen>());
  useLayoutEffect(() => {
    const el = typeof box === "function" ? box() : box.current;
    if (!el) return;
    const still = reducedMotion();
    // From the box's top, so scrolling it or something above it growing
    // between looks doesn't read as every row having moved.
    const b = el.getBoundingClientRect();
    const originY = b.top - el.scrollTop;
    const originX = b.left - el.scrollLeft;
    const was = seen.current;
    const next = new Map<string, Seen>();
    const key = `data-${attr}`;
    let joined = 0;
    const rows = [...el.querySelectorAll<HTMLElement>(`[${key}]`)].filter((row) => !row.closest("[data-ghost]"));
    const fresh = rows.filter((row) => !was.has(row.getAttribute(key)!)).length;
    // A fold opening or shutting moves the rows below it itself, and brings
    // its own rows in (Fold.tsx): no glides or fades on top of that.
    const folding = !!el.querySelector(".fold:not(.is-settled)");
    for (const row of rows) {
      const k = row.getAttribute(key)!;
      const r = row.getBoundingClientRect();
      if (!r.height) continue;
      // Where it sits without the slides still under way.
      const shift = new DOMMatrixReadOnly(getComputedStyle(row).transform).m42;
      const top = r.top - shift - originY;
      // In a fold on its way shut: it goes with the fold, not on its own.
      const folded = !!row.closest(".fold:not(.is-shown)");
      next.set(k, { top, left: r.left - originX, width: r.width, height: r.height, row, folded });
      const from = was.get(k);
      if (from === undefined) {
        if (enter && was.size && fresh <= MASS && joined < STAGGER_MAX && !row.closest(".fold:not(.is-settled)"))
          row.animate(
            { opacity: [0, 1], transform: [still ? "none" : "translateY(-4px)", "none"] },
            { duration: dur("ui"), delay: joined++ * STAGGER_MS, easing: ease("snappy"), fill: "backwards" },
          );
      } else if (!still && !folding && Math.abs(from.top - top) >= 1) {
        row.animate([{ transform: `translateY(${from.top - top}px)` }, { transform: "translateY(0)" }], {
          duration: T.ui,
          easing: ease("snappy"),
          composite: "add",
        });
      }
    }
    const left = exit ? [...was].filter(([k, gone]) => !next.has(k) && !gone.row.isConnected && !gone.folded) : [];
    if (left.length <= MASS) for (const [, gone] of left) leave(el, gone, still);
    seen.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** A row that left: a copy where it stood fades and shrinks to 0.98 as the
 *  rows under it close up, taking no input. */
function leave(box: HTMLElement, gone: Seen, still: boolean) {
  const copy = gone.row.cloneNode(true) as HTMLElement;
  for (const n of [copy, ...copy.querySelectorAll("*")]) {
    n.removeAttribute("id");
    n.removeAttribute("role");
  }
  copy.dataset.ghost = "";
  copy.setAttribute("inert", "");
  copy.setAttribute("aria-hidden", "true");
  if (getComputedStyle(box).position === "static") box.style.position = "relative";
  // From the box's scrolled origin, where an absolute child of it goes too.
  Object.assign(copy.style, {
    position: "absolute",
    margin: "0",
    zIndex: "1",
    top: `${gone.top}px`,
    left: `${gone.left}px`,
    width: `${gone.width}px`,
    height: `${gone.height}px`,
  });
  box.appendChild(copy);
  const anim = copy.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: still ? "none" : "scale(0.98)" }], {
    duration: dur("exit"),
    easing: ease("smooth"),
    fill: "forwards",
  });
  anim.finished.then(
    () => copy.remove(),
    () => copy.remove(),
  );
}
