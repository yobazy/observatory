// Rows that move slide from where they were to where they are, so a
// re-sort reads as motion, not a jump (FLIP). Rows carry their key in
// `data-flip`. Each slide is a WAAPI animation composited onto any still
// under way (as useGlide.ts does for the chat), so a second move mid-slide
// carries on from where the row is instead of starting over.
import { useLayoutEffect, useRef, type DependencyList, type RefObject } from "react";
import { T } from "../nebula/motion";
import { ease, reducedMotion } from "../nebula/reducedMotion";

/** Watches `box`'s `[data-flip]` rows after each render (or only when
 *  `deps` change). With `enter`, rows that just joined fade in from 4px
 *  above, after the first look. */
export function useFlip(box: RefObject<HTMLElement | null>, { enter = false, deps }: { enter?: boolean; deps?: DependencyList } = {}) {
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const still = reducedMotion();
    // From the box's top, so scrolling it or something above it growing
    // between looks doesn't read as every row having moved.
    const origin = el.getBoundingClientRect().top - el.scrollTop;
    const was = tops.current;
    const next = new Map<string, number>();
    for (const row of el.querySelectorAll<HTMLElement>("[data-flip]")) {
      const key = row.dataset.flip!;
      // Where it sits without the slides still under way.
      const shift = new DOMMatrixReadOnly(getComputedStyle(row).transform).m42;
      const top = row.getBoundingClientRect().top - shift - origin;
      next.set(key, top);
      if (still) continue;
      const from = was.get(key);
      if (from === undefined) {
        if (enter && was.size)
          row.animate({ opacity: [0, 1], transform: ["translateY(-4px)", "none"] }, { duration: T.ui, easing: ease("snappy") });
      } else if (Math.abs(from - top) >= 1) {
        row.animate([{ transform: `translateY(${from - top}px)` }, { transform: "translateY(0)" }], {
          duration: T.ui,
          easing: ease("snappy"),
          composite: "add",
        });
      }
    }
    tops.current = next;
  }, deps);
}
