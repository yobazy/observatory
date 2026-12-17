// The thread scrolls on behind the reply box. The dock under it (Catch me
// up, the todos, open decisions, the reply box) is measured into
// --rd-inset, how far the pane's bottom is below the reading area; the
// scroller reaches down by that much behind the dock, with as much padding
// and scroll-padding, so its scrollbar runs to the bottom edge and a wheel
// over the dock's empty sides scrolls the thread. --rd-track is the
// scrollbar's width, kept clear of the fade at the foot.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/viewport/scroll/use-native-chat-viewport-inset.ts
import { useLayoutEffect, type RefObject } from "react";

/** An overlay scrollbar takes no room but still draws: keep this much. */
const OVERLAY_TRACK = 12;

export function useDockInset(reader: RefObject<HTMLElement | null>, dock: RefObject<HTMLElement | null>, scroller: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const pane = reader.current;
    const under = dock.current;
    if (!pane || !under || typeof ResizeObserver === "undefined") return;
    let inset = -1;
    let track = -1;
    const measure = () => {
      // Every read before any write, so it lays out once.
      const bottom = pane.getBoundingClientRect().bottom;
      const top = under.getBoundingClientRect().top;
      const el = scroller.current;
      // Gutters on both sides (scrollbar-gutter: both-edges): half is the bar.
      const bar = el ? Math.max(OVERLAY_TRACK, Math.ceil((el.offsetWidth - el.clientWidth) / 2)) : OVERLAY_TRACK;
      // Text size zooms the pane: back to CSS pixels.
      const k = pane.offsetHeight ? pane.getBoundingClientRect().height / pane.offsetHeight : 1;
      const next = Math.max(0, Math.round((bottom - top) / (k > 0.01 ? k : 1)));
      if (next !== inset) pane.style.setProperty("--rd-inset", `${(inset = next)}px`);
      if (bar !== track) pane.style.setProperty("--rd-track", `${(track = bar)}px`);
    };
    // The frame after a resize: the inset resizes the scroller beside the
    // dock, and done inside the watcher that's a resize loop to the browser,
    // which leaves the scroller's own watchers a frame behind what's drawn.
    let due = 0;
    const watch = new ResizeObserver(() => {
      cancelAnimationFrame(due);
      due = requestAnimationFrame(measure);
    });
    watch.observe(pane);
    watch.observe(under);
    measure();
    return () => {
      watch.disconnect();
      cancelAnimationFrame(due);
      pane.style.removeProperty("--rd-inset");
      pane.style.removeProperty("--rd-track");
    };
  }, []);
}
