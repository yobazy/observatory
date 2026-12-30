// A list's motion, dropped in as the first child of the scrolling list it
// moves: rows glide to new places, fade in as they join and out as they go
// (useFlip.ts), and the open row's fill, one shape under the rows, slides
// from the row you were on to the one you picked (Apple's row selection)
// instead of one row going dark as another lights. `attr` names the data
// attribute rows carry their key in; `scope` names which list it is, so
// swapping one list for another in the same place (Threads, Inbox) cuts.
//
// One pass after each render, reads before writes: the rows first, then the
// fill, which rides along with its row's glide. Picks closer than 100ms
// (held arrow keys) move the fill at once so it never trails the cursor. A
// list resizing on its own (a fold settling, a row growing) is measured
// again without moving anything.
import { useLayoutEffect, useRef } from "react";
import { useAppState } from "../nebula/store";
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";
import { FlipList, placeIn, type Place } from "./useFlip";

/** Rows that can be the open one, in any of the lists, and the one that is. */
const ROWS = ".row, .side-row, .feed-row, .inbox-row";
const SELECTED = ":is(.row, .side-row, .feed-row).is-selected, .inbox-row.is-on";
const REPEAT_MS = 100;

export function ListMotion({ attr, scope, exit = true, highlight = true }: { attr: string; scope?: string; exit?: boolean; highlight?: boolean }) {
  // Each change to the app may move a row.
  useAppState();
  const mark = useRef<HTMLSpanElement>(null);
  const hl = useRef<HTMLDivElement>(null);
  const list = useRef<FlipList | null>(null);
  list.current ??= new FlipList(attr, { enter: true, exit });
  const fill = useRef<{ row: Element | null; at: number; place: Place | null; scope: string | undefined }>({ row: null, at: 0, place: null, scope });
  const watch = useRef<ResizeObserver | null>(null);
  // For the resize watcher, which outlives renders.
  const now = useRef(scope);
  now.current = scope;

  // Not the fill: it's sized here, so watching it would set this off again.
  const watchRows = (box: HTMLElement) => {
    for (const child of box.children) if (child !== hl.current && child !== mark.current) watch.current?.observe(child);
  };

  const run = (resized: boolean) => {
    const box = mark.current?.parentElement;
    if (!box) return;
    // Rows added since the last look are watched too: from the resize watcher
    // itself, once it's done, or the browser reports a resize loop.
    if (resized) requestAnimationFrame(() => watchRows(box));
    else watchRows(box);
    if (resized) list.current!.record(box, now.current);
    const glides = resized ? null : list.current!.pass(box, now.current);
    if (highlight) place(box, glides, resized);
  };

  const place = (box: HTMLElement, glides: Map<string, number> | null, resized: boolean, pressed?: HTMLElement) => {
    const el = hl.current;
    if (!el) return;
    const on = [...box.querySelectorAll<HTMLElement>(SELECTED)].filter((r) => r.offsetParent && !r.closest("[data-ghost]"));
    const row = pressed ?? on[0] ?? null;
    // The open thread listed twice (Recent, and its project) has the fill on
    // the first, and the other row's own colour.
    if (!pressed) on.forEach((r, i) => r.toggleAttribute("data-own-fill", i > 0));
    const f = fill.current;
    const swapped = f.scope !== now.current;
    f.scope = now.current;
    if (!row) {
      el.style.opacity = "0";
      // Back to the top once it has faded: left where it was, past the end
      // of a shorter list (Inbox after Threads), it's still room to scroll.
      el.style.transform = "";
      el.classList.add("is-off");
      f.row = null;
      f.place = null;
      return;
    }
    const to = placeIn(row, box);
    const at = performance.now();
    const picked = row !== f.row;
    const same = !picked && f.place && to.top === f.place.top && to.left === f.place.left && to.width === f.place.width && to.height === f.place.height;
    // Its row hasn't moved: whatever it's doing carries on.
    if (same) return;
    // Where it shows now, a slide under way included, before anything moves.
    const shown = picked && f.row && !swapped && !resized ? el.getBoundingClientRect() : null;
    const b = shown ? box.getBoundingClientRect() : null;
    const slide = shown && b && at - f.at > REPEAT_MS && !reducedMotion();
    if (picked) f.at = at;
    f.row = row;
    f.place = to;
    if (picked) for (const a of el.getAnimations()) a.cancel();
    el.classList.remove("is-off");
    el.style.opacity = "1";
    el.style.width = `${to.width}px`;
    el.style.height = `${to.height}px`;
    el.style.transform = `translate(${to.left}px, ${to.top}px)`;
    if (slide) {
      // A WAAPI slide on transform alone, to wherever its row is (the end
      // is left to the style, so a row moving mid-slide takes it along):
      // it runs on the compositor, and starts when the frame after the
      // pick is drawn, so a pick that sets off heavy work still gets it all.
      const from = `translate(${shown.left - b.left + box.scrollLeft}px, ${shown.top - b.top + box.scrollTop}px) scale(${shown.width / to.width}, ${shown.height / to.height})`;
      el.animate([{ offset: 0, transform: from }], { duration: dur("micro"), easing: ease("smooth") });
      return;
    }
    // Its row gliding to a new place (a re-sort): it glides with it.
    const dy = glides?.get(row.getAttribute(`data-${attr}`) ?? "");
    if (dy) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }], { duration: dur("ui"), easing: ease("snappy"), composite: "add" });
  };

  useLayoutEffect(() => run(false));
  useLayoutEffect(() => {
    const box = mark.current?.parentElement;
    if (!box) return;
    const cls = highlight ? "has-slide" : "has-list";
    box.classList.add(cls);
    watch.current = new ResizeObserver(() => run(true));
    watchRows(box);
    // The fill sets off for the row you press on at once, on the press:
    // opening a thread is heavy work, and the fill needn't wait for it. The
    // render that opens it finds the fill already on its way.
    // A press with a modifier (a multi-pick, a menu) isn't opening one.
    // A press that ends without opening it (dragged off, cancelled) puts the
    // fill back on the open row the frame after.
    const press = (e: PointerEvent) => {
      if (!highlight || e.button !== 0 || e.metaKey || e.shiftKey || e.ctrlKey || e.altKey) return;
      const row = (e.target as Element | null)?.closest<HTMLElement>(ROWS);
      if (!row || !box.contains(row) || row.closest("[data-ghost]") || row.matches(SELECTED)) return;
      const open = box.querySelector(SELECTED);
      place(box, null, false, row);
      const settle = () => {
        window.removeEventListener("pointerup", settle, true);
        window.removeEventListener("pointercancel", settle, true);
        // After the click has had its turn to open the row.
        requestAnimationFrame(() => {
          if (box.isConnected && box.querySelector(SELECTED) === open) place(box, null, false);
        });
      };
      window.addEventListener("pointerup", settle, true);
      window.addEventListener("pointercancel", settle, true);
    };
    box.addEventListener("pointerdown", press);
    return () => {
      box.removeEventListener("pointerdown", press);
      watch.current?.disconnect();
      watch.current = null;
      box.classList.remove(cls);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <span ref={mark} hidden />
      {highlight && <div ref={hl} className="slide-hl" aria-hidden />}
    </>
  );
}
