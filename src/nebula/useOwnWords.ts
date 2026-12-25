// A box's own words (ownWords.ts), followed as it's drawn, so words put there
// any way at all are seen: typed, pasted, dropped, or a draft kept from before.
import { useRef } from "react";
import { boxAfter, EMPTY, lastHeard } from "./ownWords";

/** Whether all that's in the box, `text`, was written in it. */
export function useOwnWords(text: string): boolean {
  const box = useRef(EMPTY);
  box.current = boxAfter(box.current, text, lastHeard());
  return box.current.own;
}
