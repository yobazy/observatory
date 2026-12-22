import { useEffect, type RefObject } from "react";
import { setState } from "../nebula/store";
import { escTaken } from "./useTopEscape";
import "./overlay.css";

/** For a view laid over the sessions and terminal (usage, settings): take
 *  focus from the terminal underneath as it opens — keystrokes must never
 *  reach an agent you can't see — and close on Esc, unless Esc is ending an
 *  edit in one of its own fields. Give it the page's heading (`tabIndex={-1}`):
 *  a control given focus shows its help, or takes keys meant for the page. */
export function useOverlayKeys(focusTarget: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const first = focusTarget.current?.querySelector<HTMLElement>("button, [tabindex], input, select");
    (first ?? focusTarget.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      // The page's own search box with nothing in it has no edit to end.
      const blank = t instanceof HTMLInputElement && t.type === "search" && !t.value && !!focusTarget.current?.closest("section")?.contains(t);
      const editing = (t instanceof HTMLInputElement && !blank) || t instanceof HTMLTextAreaElement;
      if (e.key === "Escape" && !editing && !escTaken(e)) setState({ view: "sessions" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusTarget]);
}
