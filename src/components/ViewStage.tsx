// The page over the threads (usage, settings, the inbox…): each comes in
// with a short crossfade as it slides 12px into place, and goes with a
// quicker fade, sliding back out when you return to the threads. It never
// holds up a click: the one leaving is a copy that takes no input
// (useExit.ts), and the threads stay visible under the one coming until
// it's in (styles.css .app.is-overlay).
import { useRef, type ReactNode } from "react";
import { useExit, type ExitSpec } from "./useExit";

const page = ":scope > *";
const VIEW_EXIT: ExitSpec = {
  parts: [{ sel: page, to: { opacity: 0, transform: "translateX(12px)" } }],
  // Giving way to another page, it fades in place under it.
  partsAt: (parent) =>
    (parent as Element).querySelector(":scope > .view-stage:not([data-ghost])")
      ? [{ sel: page, to: { opacity: 0, transform: "none" } }]
      : [{ sel: page, to: { opacity: 0, transform: "translateX(12px)" } }],
};

export function ViewStage({ view, children }: { view: string; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useExit(el, `view ${view}`, VIEW_EXIT);
  return (
    <div ref={el} className="view-stage" data-view={view}>
      {children}
    </div>
  );
}
