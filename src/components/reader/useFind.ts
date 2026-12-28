// Find in the thread, open or not (the bar is ReaderFind.tsx). Opening it
// unfolds the whole thread and closing folds it again, so it keeps where you
// were: opening leaves you there, and Esc goes back.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Entry } from "../../nebula/transcript";
import { useLanding, type FindStart } from "../ReaderFind";
import type { Spot, useReaderScroll } from "./useReaderScroll";

export interface Find {
  finding: boolean;
  /** The bar's box, there while it's open. */
  box: RefObject<HTMLInputElement | null>;
  /** Where the next search starts; null for wherever you are then. */
  base: RefObject<Spot | null>;
  landing: FindStart | null;
  /** ⌘F: opens it, or puts you back in its box with the words selected. */
  open: () => void;
  /** Closes it, going `back` to where you opened it, or staying here. */
  close: (back: boolean) => void;
}

export function useFind(o: {
  agentId: string;
  entries: Entry[] | undefined;
  foldTo: number | null;
  setUnfolded: (on: boolean) => void;
  scroll: ReturnType<typeof useReaderScroll>;
}): Find {
  const { scroll, setUnfolded } = o;
  const [finding, setFinding] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const base = useRef<Spot | null>(null);
  // Where it was opened. A search hit that opened it has nowhere to go back to.
  const from = useRef<Spot | null>(null);
  // Where to be once the rows have unfolded, or folded again.
  const next = useRef<Spot | null>(null);
  const landing = useLanding(o.agentId, o.entries, o.foldTo, setUnfolded, (on) => {
    from.current = null;
    setFinding(on);
  });
  useLayoutEffect(() => {
    if (next.current) scroll.goTo(next.current);
    next.current = null;
  }, [finding]);
  const open = () => {
    base.current = null;
    if (finding) {
      box.current?.focus({ preventScroll: true });
      box.current?.select();
      return;
    }
    from.current = next.current = scroll.spot();
    setUnfolded(true);
    setFinding(true);
  };
  const close = (back: boolean) => {
    next.current = (back && from.current) || scroll.spot();
    if (!back && from.current && !from.current.end) scroll.leavePlace(from.current.at);
    base.current = null;
    setFinding(false);
    scroll.scroller.current?.focus({ preventScroll: true });
  };
  return { finding, box, base, landing, open, close };
}
