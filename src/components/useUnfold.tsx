import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** The Read view's "N earlier turns" fold. Opening it adds the earlier turns
 *  above you, and WebKit doesn't anchor the scroll, so this keeps where you
 *  were: you scroll up into them instead of landing at the thread's start.
 *  `setTop` is the Read view's own scroll, so keeping your place isn't read
 *  as you scrolling. `setUnfolded` opens it without that, for callers that
 *  scroll themselves. */
export function useUnfold(scroller: RefObject<HTMLDivElement | null>, setTop: (top: number) => void) {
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
    setTop(el.scrollHeight - from.current);
    from.current = null;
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
