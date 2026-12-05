import { useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from "react";

/** The Read view's "N earlier turns" fold. Opening it adds the earlier turns
 *  above you, and WebKit doesn't anchor the scroll, so this keeps where you
 *  were: you scroll up into them instead of landing at the thread's start.
 *  `setUnfolded` opens it without that, for callers that scroll themselves. */
export function useUnfold(scroller: RefObject<HTMLDivElement | null>, stick: MutableRefObject<boolean>, lastTop: MutableRefObject<number>) {
  const [unfolded, setUnfolded] = useState(false);
  const from = useRef<number | null>(null);
  const unfold = () => {
    const el = scroller.current;
    from.current = el ? el.scrollHeight - el.scrollTop : null;
    setUnfolded(true);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!unfolded || !el || from.current === null) return;
    el.scrollTop = el.scrollHeight - from.current;
    lastTop.current = el.scrollTop;
    from.current = null;
    // Left above the bottom, so growing pictures don't pull you down to it.
    if (el.scrollHeight - el.scrollTop - el.clientHeight >= 40) stick.current = false;
  }, [unfolded]);
  return [unfolded, unfold, setUnfolded] as const;
}

/** The button the fold reads as. */
export function EarlierTurns({ turns, onOpen }: { turns: number; onOpen: () => void }) {
  return (
    <button className="rd-earlier" onClick={onOpen}>
      {turns === 1 ? "1 earlier turn" : `${turns} earlier turns`}
    </button>
  );
}
