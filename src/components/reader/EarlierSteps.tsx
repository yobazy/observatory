// The turn under way, kept to what it's doing now: once it has 3 or more
// runs of steps, the earlier ones fold behind "› 12 earlier steps" over the
// latest (stepFold.ts). A click opens them in place, keeping where you were
// as "N earlier turns" does (useUnfold.tsx), and they stay open for the turn.
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { earlierLine, earlierSteps, type EarlierSteps as Plan } from "../../nebula/stepFold";
import type { Entry } from "../../nebula/transcript";

const NONE: ReadonlySet<number> = new Set();

/** The line, and where it goes: over the row of entry `at`. */
export interface StepFold {
  at: number;
  steps: number;
  onOpen: () => void;
}

export function useEarlierSteps({
  entries,
  live,
  folded,
  scroller,
  setTop,
}: {
  entries: Entry[];
  /** The last turn is under way (and ⌘F isn't open). */
  live: boolean;
  /** The entries Worked for's fold has away. */
  folded: ReadonlySet<number>;
  scroller: RefObject<HTMLDivElement | null>;
  /** The Read view's own scroll, so keeping your place isn't read as you scrolling. */
  setTop: (top: number) => void;
}): { hidden: ReadonlySet<number>; fold: StepFold | null } {
  const now = useMemo(() => earlierSteps(entries, live), [entries, live]);
  // Once the turn ends, what this hid stays hidden where Worked for folds it
  // too: its work fading away (useTurnLeave.ts) shouldn't show first.
  const kept = useRef<Plan | null>(null);
  if (live) kept.current = now;
  const plan = live ? now : kept.current;
  const [openFor, setOpenFor] = useState<number | null>(null);
  const from = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || from.current === null) return;
    setTop(el.scrollHeight - from.current);
    from.current = null;
  }, [openFor]);
  return useMemo(() => {
    if (!plan || openFor === plan.prompt) return { hidden: NONE, fold: null };
    const hidden = new Set(live ? plan.hidden : plan.hidden.filter((n) => folded.has(n)));
    const onOpen = () => {
      const el = scroller.current;
      from.current = el ? el.scrollHeight - el.scrollTop : null;
      setOpenFor(plan.prompt);
    };
    return { hidden, fold: live || folded.has(plan.at) ? { at: plan.at, steps: plan.steps, onOpen } : null };
  }, [plan, openFor, live, folded]);
}

/** The line the earlier runs read as. */
export function EarlierStepsLine({ fold }: { fold: StepFold }) {
  return (
    <button className="rd-earlier-steps" aria-expanded={false} onClick={fold.onOpen}>
      {earlierLine(fold.steps)}
    </button>
  );
}
