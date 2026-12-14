// The Read view's chat on a spring (S109), with chat bubbles on: rows glide
// to their new places instead of jumping (glide.ts decides which), your
// message leaves the reply box as a shape that becomes its bubble, and the
// waiting "• • •" bubble widens into the reply as its text sweeps in. It
// checks after each render of the Read view and whenever the column changes
// size by itself (Seen coming in late, the pill going, a picture loading).
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { MORPH_MS, SPRING, SWEEP_MS, WIDEN_MS, springAt, springCss, springSettle } from "../nebula/motion";
import { glidePlan, growPlan, type Place, type Snapshot } from "../nebula/glide";

type Key = string | Element;
const EASE = springCss(SPRING.omega);
// springSettle is in seconds.
const SETTLE = springSettle(SPRING.omega) * 1000;

/** Plays the chat's glide in `scroller`'s first child, while `on`. `stick`
 *  says the chat is pinned to the bottom (it's kept there as rows come).
 *  `thread` starts it over, so another thread doesn't glide from this one's
 *  places. Returns `morphFrom`, to call with the reply box as you send. */
export function useGlide(scroller: RefObject<HTMLElement | null>, stick: RefObject<boolean>, on: boolean, thread: string) {
  const was = useRef<Snapshot<Key> | null>(null);
  // Glides under way on each row, and how far each started from its place.
  const live = useRef(new Map<Key, { anim: Animation; from: number }[]>());
  // The reply box as you sent, until the bubble it becomes shows up.
  const from = useRef<{ rect: DOMRect; at: number } | null>(null);
  const check = useRef(() => {});

  check.current = () => {
    const el = scroller.current;
    const col = el?.firstElementChild as HTMLElement | null;
    if (!el || !col || !on) {
      was.current = null;
      return;
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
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
      rows.set(key, { top: base + top * k, height: row.offsetHeight * k, width: row.offsetWidth * k, kind });
      els.set(key, row);
    }
    const now: Snapshot<Key> = { rows, scroll: el.scrollTop };
    // How far each row still is from its place, in the glides under way.
    const running = new Map<Key, number>();
    for (const [key, gs] of live.current) {
      const on = gs.filter((g) => g.anim.playState === "running" && typeof g.anim.currentTime === "number");
      if (!on.length) live.current.delete(key);
      else live.current.set(key, on);
      running.set(key, on.reduce((sum, g) => sum + g.from * (1 - springAt(Number(g.anim.currentTime) / 1000)), 0));
    }
    const grow = growPlan(was.current, now, running, false);
    // Your message's bubble, new since the last look, while the box's shape is fresh.
    const fresh = from.current && Date.now() - from.current.at < 2000 ? from.current.rect : null;
    const sent = fresh && was.current ? [...rows.keys()].find((k) => typeof k === "string" && k.startsWith("sent-") && !was.current!.rows.has(k)) : undefined;
    const glide = (key: Key, row: HTMLElement, from: number) => {
      // Composited: it adds to a glide under way, or to the morph.
      const anim = row.animate([{ transform: `translateY(${from / k}px)` }, { transform: "translateY(0)" }], {
        duration: SETTLE,
        easing: EASE,
        composite: "add",
      });
      live.current.set(key, [...(live.current.get(key) ?? []), { anim, from }]);
    };
    const plan = glidePlan(was.current, now, el.clientHeight, false);
    ((window as any).__gd ??= []).push({ t: Math.round(performance.now()), scroll: el.scrollTop, was: was.current?.scroll, ch: el.clientHeight, sh: el.scrollHeight, plan: plan.map((m) => [typeof m.key === "string" ? m.key : (m.key as HTMLElement).className.slice(0, 20), Math.round(m.from)]), stick: stick.current });
    for (const move of plan) {
      const row = els.get(move.key);
      if (row && move.key !== grow?.key && move.key !== sent) glide(move.key, row, move.from);
    }
    if (grow) {
      const row = els.get(grow.key)!;
      widen(row, grow, k);
      if (grow.from) glide(grow.key, row, grow.from);
    }
    if (sent !== undefined) {
      morph(els.get(sent)!, fresh!, k);
      from.current = null;
    }
    was.current = now;
  };

  // After every render of the Read view.
  useLayoutEffect(() => check.current());
  // A new thread starts over.
  useLayoutEffect(() => {
    was.current = null;
  }, [thread]);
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
    const stop = () => {
      for (const gs of live.current.values()) for (const g of gs) g.anim.cancel();
      live.current.clear();
    };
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

  return {
    /** Your message is leaving the reply box: its bubble starts there. */
    morphFrom(box: Element | null) {
      from.current = on && box ? { rect: box.getBoundingClientRect(), at: Date.now() } : null;
    },
  };
}

/** Your message's bubble, starting as the reply box (its width, its place)
 *  and springing to its own over MORPH_MS. */
function morph(row: HTMLElement, box: DOMRect, k: number) {
  row.dataset.morph = "";
  const end = row.getBoundingClientRect();
  // Right-aligned, at the box's width its left edge would be here.
  const dx = box.left - (end.right - box.width);
  const dy = box.top - end.top;
  row.animate(
    [
      { transform: `translate(${dx / k}px, ${dy / k}px)`, width: `${box.width / k}px`, maxWidth: "none" },
      { transform: "none", width: `${end.width / k}px`, maxWidth: "none" },
    ],
    { duration: MORPH_MS, easing: EASE },
  );
}

/** The reply, growing out of the waiting bubble: it starts at the bubble's
 *  place and size, the dots fading, widens to its own over WIDEN_MS, and its
 *  text is revealed left to right over SWEEP_MS. */
function widen(row: HTMLElement, grow: { width: number; height: number }, k: number) {
  row.dataset.grow = "";
  const w = row.offsetWidth;
  const h = row.offsetHeight;
  const right = Math.max(0, w - grow.width / k);
  const bottom = Math.max(0, h - grow.height / k);
  const anims = [
    row.animate([{ clipPath: `inset(0 ${right}px ${bottom}px 0 round 20px)` }, { clipPath: "inset(0 0 0 0 round 20px)" }], {
      duration: WIDEN_MS,
      easing: EASE,
    }),
  ];
  for (const part of row.children) {
    anims.push(part.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: SWEEP_MS, easing: "ease-out" }));
  }
  Promise.allSettled(anims.map((a) => a.finished)).then(() => delete row.dataset.grow);
}
