// The page over the threads (usage, settings, the inbox…). It's there,
// opaque, the frame you ask for it; what's on it fades in as it slides 6px
// into place (styles.css). Another page coming simply covers it. Going back
// to the threads, a copy of it fades and slides back out over them
// (useExit.ts), taking no input.
import { useRef, type ReactNode } from "react";
import { getState } from "../nebula/store";
import { pageLeavesCopy } from "../nebula/exitShelf";
import { useExit, type ExitSpec } from "./useExit";

const VIEW_EXIT: ExitSpec = {
  parts: [{ sel: ":scope > *", to: { opacity: 0, transform: "translateX(6px)" } }],
  // A page replacing it is opaque from its first frame: a copy wouldn't show.
  skip: () => !pageLeavesCopy(getState().view),
  same: (el, copy) => el.dataset.view === copy.dataset.view,
  // Under the page that's up, if one is.
  before: (parent) => (parent as Element).querySelector(":scope > .view-stage:not([data-ghost])"),
};

export function ViewStage({ view, children }: { view: string; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useExit(el, "view", VIEW_EXIT);
  return (
    <div ref={el} className="view-stage" data-view={view}>
      {children}
    </div>
  );
}
