// The dimmed backdrop every dialog sits on. It renders on the body: opened
// from inside the sidebar's folds and sliding rows, a fixed backdrop would
// otherwise be held inside them and cropped to the task list. Closing, the
// backdrop fades as the dialog shrinks back a little (useExit.ts); the
// palette, summoned by a key, only fades, and quicker.
import { useEffect, useRef, useState, type HTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { useExit, type ExitSpec } from "./useExit";

const DIALOG: ExitSpec = {
  parts: [{ to: { opacity: 0 } }, { sel: ":scope > *", to: { opacity: 0, transform: "scale(0.96)" } }],
};
const PALETTE: ExitSpec = { parts: [{ to: { opacity: 0 } }], ms: "key", enterMs: "key" };

/** `returnFocus`: closed, the keys go back to what opened it, if that's still
 *  there and nothing else has taken them. */
export function Scrim({ className, returnFocus = false, ...rest }: HTMLAttributes<HTMLDivElement> & { returnFocus?: boolean }) {
  const [opener] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      if (returnFocus) requestAnimationFrame(() => document.activeElement === document.body && opener instanceof HTMLElement && opener.focus());
    },
    [returnFocus, opener],
  );
  const el = useRef<HTMLDivElement>(null);
  const palette = className?.includes("scrim-palette");
  useExit(el, palette ? "palette" : "dialog", palette ? PALETTE : DIALOG);
  return createPortal(<div ref={el} className={className ? `scrim ${className}` : "scrim"} {...rest} />, document.body);
}
