// The open thread's fill in a list, as one shape that slides from the row
// you were on to the one you picked (Apple's row selection), instead of one
// row going dark as another lights. It sits under the rows in its list
// (styles.css .has-slide), on --t-micro; held arrow keys, picking faster
// than 100ms apart, move it at once so it never trails the cursor. A row
// moving under it (a fold opening, the list re-sorting) takes it along
// without a slide of its own.
import { useLayoutEffect, useRef } from "react";
import { useAppState } from "../nebula/store";
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";

/** Rows that can be the open one, in any of the lists. */
const SELECTED = ":is(.row, .side-row, .feed-row).is-selected, .inbox-row.is-on";
const REPEAT_MS = 100;

/** Put it first inside the scrolling list it marks. */
export function SlidingHighlight() {
  // Each change to the app may move the open row.
  useAppState();
  const el = useRef<HTMLDivElement>(null);
  const last = useRef<{ row: Element | null; at: number }>({ row: null, at: 0 });

  const place = (slide: boolean) => {
    const hl = el.current;
    const box = hl?.parentElement;
    if (!hl || !box) return;
    box.classList.add("has-slide");
    // Its own list's row, not one in a list nested in it with a highlight of its own.
    const row = [...box.querySelectorAll(SELECTED)].find((r) => r.closest(".has-slide") === box && (r as HTMLElement).offsetParent && !r.closest("[data-ghost]")) ?? null;
    if (!row) {
      hl.style.opacity = "0";
      last.current.row = null;
      return;
    }
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    // Where the row stands without a glide under way.
    const shift = new DOMMatrixReadOnly(getComputedStyle(row).transform).m42;
    const x = r.left - b.left + box.scrollLeft;
    const y = r.top - shift - b.top + box.scrollTop;
    const now = performance.now();
    const moved = row !== last.current.row;
    const appear = !last.current.row;
    // A new pick slides, unless picks come faster than a slide (key repeat)
    // or it's the first; a row moving on its own carries it.
    const glide = slide && moved && !appear && now - last.current.at > REPEAT_MS;
    if (moved) last.current = { row, at: now };
    // A slide under way carries on to the row's new place in the time it
    // had left; a new pick starts a whole one. Either starts from where it
    // shows now.
    const running = hl.getAnimations().filter((a) => !(a instanceof CSSTransition) && a.playState === "running");
    const left = Math.max(0, ...running.map((a) => Number(a.effect?.getComputedTiming().endTime ?? 0) - Number(a.currentTime ?? 0)));
    const was = glide || left > 16 ? hl.getBoundingClientRect() : null;
    for (const a of running) a.cancel();
    hl.style.opacity = "1";
    hl.style.width = `${r.width}px`;
    hl.style.height = `${r.height}px`;
    hl.style.transform = `translate(${x}px, ${y}px)`;
    if (!was || reducedMotion()) return;
    // A WAAPI slide on transform alone: it runs on the compositor, and it
    // starts when the frame after the pick is drawn, so a pick that sets
    // off heavy work still gets its whole slide.
    const from = `translate(${was.left - b.left + box.scrollLeft}px, ${was.top - b.top + box.scrollTop}px) scale(${was.width / r.width}, ${was.height / r.height})`;
    hl.animate([{ transform: from }, { transform: `translate(${x}px, ${y}px)` }], { duration: glide ? dur("micro") : left, easing: ease("smooth") });
  };

  useLayoutEffect(() => place(true));
  useLayoutEffect(() => {
    const box = el.current?.parentElement;
    if (!box) return;
    // Folds opening and rows growing move the open row by themselves.
    const watch = new ResizeObserver(() => place(false));
    for (const child of box.children) watch.observe(child);
    return () => {
      watch.disconnect();
      box.classList.remove("has-slide");
    };
  }, []);
  return <div ref={el} className="slide-hl" aria-hidden />;
}
