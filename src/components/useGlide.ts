// The Read view's chat on a spring (S109), with chat bubbles on: rows glide
// together and new messages fade in at their final width (arrival.css). It
// measures the rows when what they show changes (`version`) and whenever the
// column changes size by itself (Seen coming in late, the pill going, a
// picture loading), not on every render: a 600-row thread is a lot to measure.
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { T } from "../nebula/motion";
import { ease } from "../nebula/reducedMotion";
import { changedAbove, glidePlan, landPlan, type Place, type Snapshot } from "../nebula/glide";

type Key = string | Element;

/** Plays the chat's glide in `scroller`'s first child, while `on`. `pin`
 *  keeps the chat at the bottom if it's following it, as rows come.
 *  `thread` starts it over, so another thread doesn't glide from this one's
 *  places. `version` lists what decides the rows (the entries, what's
 *  folded, what's on its way): it measures after a render that changed one. */
export function useGlide(scroller: RefObject<HTMLElement | null>, pin: () => void, on: boolean, thread: string, version: unknown[]) {
  const was = useRef<Snapshot<Key> | null>(null);
  // Glides under way on each row, and how far each started from its place.
  const live = useRef(new Map<Key, Map<Animation, number>>());
  // Keep the waiting line's place if the turn ends before its reply arrives.
  const dots = useRef<{ top: number; gone: number } | null>(null);
  const check = useRef(() => {});

  check.current = () => {
    const el = scroller.current;
    const col = el?.firstElementChild as HTMLElement | null;
    if (!el || !col || !on) {
      was.current = null;
      return;
    }
    pin();
    // Screen pixels per CSS pixel of the column (Read view text size zooms it).
    const k = col.offsetHeight ? col.getBoundingClientRect().height / col.offsetHeight : 1;
    const base = col.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    const rows = new Map<Key, Place>();
    const els = new Map<Key, HTMLElement>();
    for (const row of col.children) {
      if (!(row instanceof HTMLElement)) continue;
      const key: Key = row.dataset.glide ?? row;
      const top = row.offsetParent === col ? row.offsetTop : row.offsetTop - col.offsetTop;
      const kind = row.dataset.glide === "waiting" ? "waiting" : row.classList.contains("rd-reply") ? "reply" : undefined;
      rows.set(key, { top: base + top * k, height: row.offsetHeight * k, kind });
      els.set(key, row);
    }
    const now: Snapshot<Key> = { rows, scroll: el.scrollTop };
    // A finished turn's work folding away moves the rows under it itself.
    if (col.querySelector(":scope > .rd-leave") || changedAbove(was.current, now)) {
      dots.current = null;
      was.current = now;
      return;
    }
    const waiting = rows.get("waiting");
    if (waiting) dots.current = { top: waiting.top - now.scroll, gone: 0 };
    else if (dots.current && !dots.current.gone) {
      // A fast reply can arrive while the waiting line is still gliding.
      for (const [anim, from] of live.current.get("waiting") ?? []) {
        dots.current.top += from * (1 - (anim.effect?.getComputedTiming().progress ?? 1));
      }
      dots.current.gone = performance.now();
    }
    if (dots.current?.gone && performance.now() - dots.current.gone > 1500) dots.current = null;
    const land = landPlan(dots.current, was.current, now, false);
    // The transcript replaces Sending with a new element under the same key.
    // Hand it the running animation, including the remaining velocity.
    for (const [key, gs] of live.current) {
      const row = els.get(key);
      for (const anim of gs.keys()) {
        if (!row) anim.cancel();
        else if (anim.effect instanceof KeyframeEffect && anim.effect.target !== row) anim.effect.target = row;
      }
      if (!row) live.current.delete(key);
    }
    const glide = (key: Key, row: HTMLElement, from: number, source?: Animation) => {
      // A second change adds to any movement still under way.
      const anim = row.animate([{ transform: `translateY(${from / k}px)` }, { transform: "translateY(0)" }], {
        duration: T.chat,
        easing: ease("smooth"),
        composite: "add",
      });
      if (source?.startTime != null) anim.startTime = source.startTime;
      else if (source?.currentTime != null) anim.currentTime = source.currentTime;
      const gs = live.current.get(key) ?? new Map<Animation, number>();
      gs.set(anim, from);
      live.current.set(key, gs);
      const done = () => {
        gs.delete(anim);
        if (!gs.size && live.current.get(key) === gs) live.current.delete(key);
      };
      anim.finished.then(done, done);
    };
    // New rows under the reply (its changed files) come up with it.
    const keys = [...rows.keys()];
    const together = new Set(land ? keys.slice(keys.indexOf(land.key)).filter((key) => !was.current?.rows.has(key)) : []);
    const moves = glidePlan(was.current, now, el.clientHeight, false, new Set(live.current.keys()));
    // Match the neighbour's spring at its current time before adding this
    // render's movement. Otherwise a fast "Working" can pass through a send.
    for (const { key, follow } of moves) {
      if (follow === undefined || together.has(key)) continue;
      for (const [anim, from] of live.current.get(follow) ?? []) {
        glide(key, els.get(key)!, from, anim);
      }
    }
    for (const { key, from } of moves) {
      if (!together.has(key) && Math.abs(from) >= 0.5) glide(key, els.get(key)!, from);
    }
    if (land) {
      if (Math.abs(land.from) >= 0.5 && Math.abs(land.from) <= el.clientHeight) {
        for (const key of together) glide(key, els.get(key)!, land.from);
      }
      dots.current = null;
    }
    was.current = now;
  };

  const stop = () => {
    for (const gs of live.current.values()) for (const anim of gs.keys()) anim.cancel();
    live.current.clear();
    dots.current = null;
  };
  // Clear the old thread before measuring its replacement.
  useLayoutEffect(() => () => {
    stop();
    was.current = null;
  }, [thread, on]);
  useLayoutEffect(() => check.current(), [on, thread, ...version]);
  // The column changing size on its own, and scrolling, which isn't a move.
  useEffect(() => {
    const el = scroller.current;
    const col = el?.firstElementChild;
    if (!el || !col) return;
    const watch = new ResizeObserver(() => check.current());
    watch.observe(col);
    watch.observe(el);
    const scrolled = () => {
      if (was.current) was.current.scroll = el.scrollTop;
    };
    // Scrolling by hand stops a glide where it is.
    el.addEventListener("scroll", scrolled, { passive: true });
    el.addEventListener("wheel", stop, { passive: true });
    el.addEventListener("touchstart", stop, { passive: true });
    return () => {
      watch.disconnect();
      el.removeEventListener("scroll", scrolled);
      el.removeEventListener("wheel", stop);
      el.removeEventListener("touchstart", stop);
    };
  }, [scroller.current, on]);
}
