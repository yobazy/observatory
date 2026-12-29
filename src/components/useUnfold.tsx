import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { earlierPage, type Fold } from "../nebula/readmark";
import type { Entry } from "../nebula/transcript";

/** How near the top of what's shown, in pixels, the turns before it come in:
 *  this, or a screen in a tall window. */
const NEAR_TOP_PX = 600;
/** How many come at a time. */
const PAGE_TURNS = 8;

/** The Read view's earlier turns, folded away as the thread opens (`plan`).
 *  They come in a page at a time, above you, as you scroll up near them, so
 *  there's no stopping at the fold. This keeps where you were as they do.
 *  `setTop` is the Read view's own scroll, so keeping your place isn't read
 *  as you scrolling, and `moved` says you've scrolled by hand: a jump gliding
 *  past isn't stopped by a page coming in. `unfoldHere` opens the whole
 *  thread the same way, for a jump that sets off from where you are; `setUnfolded`
 *  opens it without keeping your place (`reading`), for callers that scroll
 *  themselves at once.
 *  The idea, and the distance, are Orca's (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/viewport/history/use-native-chat-older-history-autoload.ts */
export function useUnfold(o: {
  scroller: RefObject<HTMLDivElement | null>;
  setTop: (top: number) => void;
  reading: RefObject<unknown>;
  moved: RefObject<boolean>;
  entries: Entry[];
  plan: Fold | null;
}) {
  const { scroller, moved } = o;
  // Null until some have come in: then the plan's fold is where it starts.
  const [opened, setOpened] = useState<Fold | null>(null);
  const fold = opened ?? o.plan;
  const foldTo = fold?.foldTo ?? null;
  const from = useRef<number | null>(null);
  // The whole thread was asked for. It may not be drawn yet, and a page coming
  // in before it is would take its place, leaving the rest folded.
  const whole = useRef(false);
  const open = (turns: number) => {
    const el = scroller.current;
    if (foldTo === null || whole.current) return;
    from.current = el ? el.scrollHeight - el.scrollTop : null;
    // At once: you may be mid-flick, and a frame later you'd be somewhere else.
    flushSync(() => setOpened(earlierPage(o.entries, foldTo, turns)));
    // Not drawn after all: where you were is no use by the time it is.
    from.current = null;
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    // The caller says where to be: nothing to keep in place, nor anything
    // noted as you waited for this to be drawn.
    if (whole.current) o.reading.current = null;
    if (!el || from.current === null) return;
    o.setTop(el.scrollHeight - from.current);
    from.current = null;
  }, [foldTo]);
  /** You scrolled, or pushed up (`up`) with nowhere left to go. */
  const reach = (up = false) => {
    const el = scroller.current;
    if (el && (up || moved.current) && el.scrollTop < Math.max(NEAR_TOP_PX, el.clientHeight)) open(PAGE_TURNS);
  };
  const setUnfolded = (on: boolean) => {
    whole.current = on;
    setOpened(on ? { foldTo: null, turns: 0 } : null);
  };
  return { foldTo, turns: fold?.turns ?? 0, unfold: () => open(PAGE_TURNS), unfoldHere: () => open(Infinity), setUnfolded, reach };
}

/** The button the fold reads as, for when nothing's been scrolled. */
export function EarlierTurns({ turns, onOpen }: { turns: number; onOpen: () => void }) {
  return (
    <button className="rd-earlier" onClick={onOpen}>
      {turns === 1 ? "1 earlier turn" : `${turns} earlier turns`}
    </button>
  );
}
