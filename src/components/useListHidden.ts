// Whether the list beside the rail is hidden, and what hides and shows it.
// In Decisions the list is the Inbox, beside its cards. ⌘B there is its own
// choice, kept apart from the other pages': until you make one, it's as
// theirs is. Fluid Home lies over the list: ⌘B there brings the list up, as
// its icons on the rail do, rather than hiding it where you can't see it go.
import { useCallback, useLayoutEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { getState, setState } from "../nebula/store";
import { startSlide, useHidden } from "./Resizer";
import { useRemembered } from "./SidebarChips";

type To = boolean | ((hidden: boolean) => boolean);

let hiddenNow = false;
let savedNow = false;
let setNow: (to: To) => void = () => {};
const subs = new Set<() => void>();

/** For a page's own button: whether the list is hidden, and a way to it. */
export const useListAway = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => hiddenNow,
  );
export const showList = () => setNow(false);
/** Whether you put the list away yourself (⌘B), on every page but Decisions. */
export const listPutAway = () => savedNow;

export function useListHidden(app: RefObject<HTMLElement | null>, decisions: boolean, covered = false): [boolean, (to: To) => void] {
  const [saved, setSaved] = useHidden("projects");
  const [there, setThere] = useRemembered<boolean | null>("observatory.hidden.decisions", (raw) => (raw === null ? null : raw === "1"), (v) => (v ? "1" : "0"));
  // A step behind `decisions`, so the columns are measured before they move.
  const [at, setAt] = useState(decisions);
  useLayoutEffect(() => {
    if (decisions === at) return;
    if ((there ?? saved) !== saved) startSlide(app.current);
    setAt(decisions);
  }, [decisions, at, saved, there, app]);
  const hidden = at ? (there ?? saved) : saved;
  const set = useCallback(
    (to: To) => {
      startSlide(app.current);
      if (covered && getState().view === "home") {
        setSaved(false);
        return setState({ view: "sessions" });
      }
      // By the page now: what leaves Decisions for a list shows that page's.
      if (at && getState().view === "inbox") setThere(typeof to === "function" ? to(there ?? saved) : to);
      else setSaved(to);
    },
    [at, there, saved, covered, setThere, setSaved, app],
  );
  useLayoutEffect(() => {
    hiddenNow = hidden;
    savedNow = saved;
    setNow = set;
    subs.forEach((f) => f());
  }, [hidden, saved, set]);
  return [hidden, set];
}
