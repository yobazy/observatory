// The phone layout (S41): below PHONE_WIDTH the app shows one column at a
// time. The thread list first; tapping a thread opens it (its Read view and
// reply box, the terminal a tap away), and ‹ Threads goes back. The browser's
// back (or a swipe back in Safari) does the same. Only the web build: the Mac
// app keeps its columns however narrow its window.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { getState, setState, subscribe } from "../nebula/store";
import { getSidebarPrefs, setSidebarPrefs } from "../nebula/sidebarLayout";
import { IS_WEB } from "./platform";
import { useThreadLink } from "./threadLink";
import "./phone.css";

export const PHONE_WIDTH = 700;
const QUERY = `(max-width: ${PHONE_WIDTH}px)`;

function watchNarrow(cb: () => void) {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

export type PhonePane = "list" | "thread";

/** How far the keyboard covers the page, as `--kb`: a home-screen app's
 *  page keeps its height when the keyboard comes up, so sheets and the reply
 *  box would sit under it. */
function useKeyboardInset(on: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!on || !vv) return;
    // iOS pans the page up under the keyboard rather than shrinking it, so
    // the inset is what the visual viewport lost, and the pan is undone: the
    // padding does its job. Zoomed in, the viewport shrinks for no keyboard.
    const update = () => {
      const kb = Math.abs(vv.scale - 1) < 0.01 ? Math.max(0, Math.round(window.innerHeight - vv.height)) : 0;
      root.style.setProperty("--kb", `${kb}px`);
      if (kb > 0 && window.scrollY !== 0) window.scrollTo(0, 0);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      root.style.removeProperty("--kb");
    };
  }, [on]);
}

/** Opened from the home screen, not in a Safari tab. */
function standalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

/** A swipe in from the left edge goes back, as in a native app: a
 *  home-screen app has no browser swipe to do it. In a Safari tab, Safari's
 *  own swipe does, and both would go back twice. */
function useEdgeSwipe(active: boolean, back: () => void) {
  useEffect(() => {
    if (!active || !standalone()) return;
    let from: { x: number; y: number } | null = null;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      // Not under a sheet, over another view, or while a selection is dragged.
      const busy =
        document.querySelector(".scrim") || getState().view !== "sessions" || !(window.getSelection()?.isCollapsed ?? true);
      from = !busy && e.touches.length === 1 && t.clientX < EDGE_PX ? { x: t.clientX, y: t.clientY } : null;
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const t = e.touches[0];
      const dx = t.clientX - from.x;
      if (Math.abs(t.clientY - from.y) > SWIPE_SLOP_PX) from = null;
      else if (dx > SWIPE_PX) {
        from = null;
        back();
      }
    };
    const end = () => (from = null);
    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchmove", move, { passive: true });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    return () => {
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
    };
  }, [active, back]);
}

/** Holding a finger on something opens its right-click menu (a project's
 *  settings, a thread's actions): iOS sends no contextmenu of its own. The
 *  tap that ends the hold doesn't also open what was held. */
function useLongPress(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let from: { x: number; y: number } | null = null;
    let fired = false;
    const cancel = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      from = null;
    };
    const start = (e: TouchEvent) => {
      cancel();
      fired = false;
      const t = e.touches[0];
      const target = e.target as HTMLElement | null;
      if (e.touches.length !== 1 || !target || target.closest("input, textarea, [contenteditable=true], .xterm")) return;
      from = { x: t.clientX, y: t.clientY };
      timer = setTimeout(() => {
        timer = null;
        fired = true;
        const at = from ?? { x: t.clientX, y: t.clientY };
        target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
      }, HOLD_MS);
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (from && Math.hypot(t.clientX - from.x, t.clientY - from.y) > HOLD_SLOP_PX) cancel();
    };
    const click = (e: MouseEvent) => {
      if (!fired) return;
      fired = false;
      e.preventDefault();
      // Before the row-opening listener below, which sits on the document too.
      e.stopImmediatePropagation();
    };
    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchmove", move, { passive: true });
    // The lift after a hold: no mouse events after it, which would land
    // outside the menu just opened and shut it.
    const end = (e: TouchEvent) => {
      cancel();
      if (fired && e.cancelable) e.preventDefault();
    };
    document.addEventListener("touchend", end, { passive: false });
    document.addEventListener("touchcancel", cancel);
    document.addEventListener("click", click, true);
    return () => {
      cancel();
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", cancel);
      document.removeEventListener("click", click, true);
    };
  }, [on]);
}

const HOLD_MS = 500;
const HOLD_SLOP_PX = 10;
const EDGE_PX = 24;
const SWIPE_PX = 70;
const SWIPE_SLOP_PX = 40;
/** As long as the longest slide in phone.css. */
const SLIDE_MS = 320;

/** Whether the phone layout is on: the web build, narrower than a tablet. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(watchNarrow, () => IS_WEB && window.matchMedia(QUERY).matches);
}

export function usePhone(): { on: boolean; pane: PhonePane; moving: boolean; back: () => void } {
  const on = useIsPhone();
  // The one-column sidebar holds the threads; the two-column layout's tasks
  // column has no room here.
  useEffect(() => {
    if (on && getSidebarPrefs().layout !== "river") setSidebarPrefs({ layout: "river" });
  }, [on]);
  // On the root too, for what's drawn outside the app (dialogs, menus).
  useEffect(() => {
    document.documentElement.classList.toggle("is-phone", on);
  }, [on]);
  useKeyboardInset(on);
  useLongPress(on);

  // The list first, even with a thread remembered from last time.
  const [pane, setPane] = useState<PhonePane>("list");
  // Slides play when the pane changes, not on load or on turning the phone.
  const [moving, setMoving] = useState(false);
  const shown = useRef(pane);
  // Before paint, so the new pane never shows a frame in place before sliding.
  useLayoutEffect(() => {
    if (shown.current === pane) return;
    shown.current = pane;
    setMoving(true);
    const t = setTimeout(() => setMoving(false), SLIDE_MS);
    return () => clearTimeout(t);
  }, [pane]);

  const open = useCallback(() => {
    if (!getState().selectedSession) return;
    setPane((p) => {
      if (p === "list") history.pushState({ phone: "thread" }, "");
      return "thread";
    });
  }, []);

  // A tap on a thread's row opens it, in a project or in the cards over the
  // list (Waiting on you, While you were away, Working). Picking a project
  // also picks its last thread, so a selection alone isn't enough: the tap
  // has to be on a row.
  useEffect(() => {
    if (!on) return;
    const onClick = (e: MouseEvent) => {
      const row = (e.target as HTMLElement | null)?.closest?.("[data-agent], .side-row");
      if (!row || row.closest(".column-terminal")) return;
      setTimeout(open, 0);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [on, open]);

  // So does a link to one (`/?thread=<id>`, S48), on the phone.
  const openLinked = useCallback(() => {
    if (window.matchMedia(QUERY).matches) open();
  }, [open]);
  useThreadLink(openLinked);

  // So does opening one from a view over the list (Decisions, the inbox):
  // the thread is picked, then the view closes.
  useEffect(() => {
    let { view, selectedSession } = getState();
    let picked = false;
    return subscribe(() => {
      const s = getState();
      if (s.selectedSession !== selectedSession && (view !== "sessions" || s.view !== "sessions")) picked = true;
      ({ view, selectedSession } = s);
      if (!s.selectedSession) {
        picked = false;
        setPane("list");
      } else if (picked && s.view === "sessions") {
        picked = false;
        open();
      }
    });
  }, [open]);

  // Back lets the thread go, so tapping the same one again opens it again.
  const toList = useCallback(() => {
    setPane("list");
    setState({ selectedSession: null });
  }, []);
  useEffect(() => {
    const onPop = () => toList();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [toList]);
  const back = useCallback(() => {
    if (history.state?.phone === "thread") history.back();
    else toList();
  }, [toList]);

  useEdgeSwipe(on && pane === "thread", back);

  return { on, pane, moving, back };
}

/** Back to the list, beside an open thread's name. */
export function PhoneBack({ onBack }: { onBack: () => void }) {
  return (
    <div className="phone-back">
      <button type="button" className="phone-back-btn" onClick={onBack} aria-label="Back to threads" title="Back to threads">
        <svg width="12" height="20" viewBox="0 0 12 20" aria-hidden>
          <path d="M10 2 2 10l8 8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}

/** Under the thread list: start a task, in whichever project you pick. */
export function PhoneNewTask({ onNewTask }: { onNewTask: () => void }) {
  return (
    <button type="button" className="btn btn-primary phone-fab" onClick={onNewTask} aria-label="New task">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
        <path d="M8 2v12M2 8h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      New task
    </button>
  );
}
