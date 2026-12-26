// A dialog over another (Add a project over New task) keeps the keys: the ones
// under it are inert until it closes, so Tab can't reach their buttons, even
// while its own are all off and there's nothing in it for Tab to stop on.
import { useLayoutEffect, type RefObject } from "react";

export function useOver(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const under = [...document.querySelectorAll<HTMLElement>(".scrim")].filter((el) => !el.inert && !el.contains(box.current));
    under.forEach((el) => (el.inert = true));
    return () => under.forEach((el) => (el.inert = false));
  }, [box]);
}
