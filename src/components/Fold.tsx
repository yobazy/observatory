// A block that folds open and shut smoothly: its height eases between none
// and its content's (a grid row from 0fr to 1fr, so no measuring), and what's
// inside stays until it has folded away, then goes.
import {
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { T } from "../nebula/motion";
import { reducedMotion } from "../nebula/reducedMotion";

/** How long a fold takes: .fold's --fold-ms in styles.css is --t-layout. */
const FOLD_MS = T.layout;

export function Fold({
  open,
  className,
  children,
  ...rest
}: { open: boolean; className?: string; children: ReactNode } & Omit<
  HTMLAttributes<HTMLDivElement>,
  "children"
>) {
  // Whether the content is there at all, and whether it's folded out.
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  // Fully open and still: nothing's clipped then, focus rings included.
  const [settled, setSettled] = useState(open);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    setShown(false);
    setSettled(false);
    const t = window.setTimeout(() => setMounted(false), FOLD_MS + 40);
    return () => window.clearTimeout(t);
  }, [open]);
  // Once it's in, folded, read its layout so the browser has the folded
  // height to ease from, then fold it out.
  useLayoutEffect(() => {
    if (!open || !mounted || shown) return;
    void box.current?.offsetHeight;
    setShown(true);
    // Without motion there's no transition to end.
    if (reducedMotion())
      setSettled(true);
  }, [open, mounted, shown]);
  if (!mounted) return null;
  return (
    <div
      ref={box}
      className={`fold${shown ? " is-shown" : ""}${settled && shown ? " is-settled" : ""}`}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
      onTransitionEnd={(e) =>
        e.target === box.current &&
        e.propertyName === "grid-template-rows" &&
        setSettled(open)
      }
    >
      <div
        className={className ? `fold-inner ${className}` : "fold-inner"}
        {...rest}
      >
        {children}
      </div>
    </div>
  );
}
