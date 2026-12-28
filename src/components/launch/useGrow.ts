// A text box as tall as what's in it (New task's): it grows as you type or
// dictate, up to its CSS max-height, then scrolls.
import { useLayoutEffect, type RefObject } from "react";

export function useGrow(box: RefObject<HTMLTextAreaElement | null>, value: string) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    // Its border too: scrollHeight leaves it out.
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [box, value]);
}
