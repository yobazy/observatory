// Whether the list beside the rail is hidden, and what hides and shows it.
// Decisions has the page to itself: opening it puts the list away, ⌘B or its
// button brings it back over there, and leaving puts it back as it was. So
// what you pick in Decisions is Decisions' own, and never the saved choice.
import { useCallback, useLayoutEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { startSlide, useHidden } from "./Resizer";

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

export function useListHidden(app: RefObject<HTMLElement | null>, alone: boolean): [boolean, (to: To) => void] {
  const [saved, setSaved] = useHidden("projects");
  // A step behind `alone`, so the columns are measured before they move.
  const [page, setPage] = useState({ alone, hidden: true });
  useLayoutEffect(() => {
    if (alone === page.alone) return;
    if (!saved || !page.hidden) startSlide(app.current);
    setPage({ alone, hidden: true });
  }, [alone, page, saved, app]);
  const hidden = page.alone ? page.hidden : saved;
  const set = useCallback(
    (to: To) => {
      startSlide(app.current);
      if (page.alone) setPage((p) => ({ ...p, hidden: typeof to === "function" ? to(p.hidden) : to }));
      else setSaved(to);
    },
    [page.alone, setSaved, app],
  );
  useLayoutEffect(() => {
    hiddenNow = hidden;
    savedNow = saved;
    setNow = set;
    subs.forEach((f) => f());
  }, [hidden, saved, set]);
  return [hidden, set];
}
