// The phone layout (S41): below PHONE_WIDTH the app shows one column at a
// time. The thread list first; tapping a thread opens it (its Read view and
// reply box, the terminal a tap away), and ‹ Threads goes back. The browser's
// back (or a swipe back in Safari) does the same. Only the web build: the Mac
// app keeps its columns however narrow its window.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { getState, setState, subscribe } from "../nebula/store";
import { getSidebarPrefs, setSidebarPrefs } from "../nebula/sidebarLayout";
import { IS_WEB } from "./platform";
import "./phone.css";

export const PHONE_WIDTH = 700;
const QUERY = `(max-width: ${PHONE_WIDTH}px)`;

function watchNarrow(cb: () => void) {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

export type PhonePane = "list" | "thread";

export function usePhone(): { on: boolean; pane: PhonePane; back: () => void } {
  const on = useSyncExternalStore(watchNarrow, () => IS_WEB && window.matchMedia(QUERY).matches);
  // The one-column sidebar holds the threads; the two-column layout's tasks
  // column has no room here.
  useEffect(() => {
    if (on && getSidebarPrefs().layout !== "river") setSidebarPrefs({ layout: "river" });
  }, [on]);

  // The list first, even with a thread remembered from last time.
  const [pane, setPane] = useState<PhonePane>("list");

  const open = useCallback(() => {
    if (!getState().selectedSession) return;
    setPane((p) => {
      if (p === "list") history.pushState({ phone: "thread" }, "");
      return "thread";
    });
  }, []);

  // A tap on a thread's row opens it. Picking a project also picks its last
  // thread, so a selection alone isn't enough: the tap has to be on a row.
  useEffect(() => {
    if (!on) return;
    const onClick = (e: MouseEvent) => {
      const row = (e.target as HTMLElement | null)?.closest?.("[data-agent]");
      if (!row || row.closest(".column-terminal")) return;
      setTimeout(open, 0);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [on, open]);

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

  return { on, pane, back };
}

/** The bar over an open thread on a phone. */
export function PhoneBack({ onBack }: { onBack: () => void }) {
  return (
    <div className="phone-back">
      <button type="button" className="phone-back-btn" onClick={onBack} aria-label="Back to threads">
        ‹ Threads
      </button>
    </div>
  );
}
