// What's folded to a line over the reply box: earlier decisions, the todos,
// the agents a thread works with. It opens and shuts smoothly between its
// line and its height, which stops at .rd-open's max-height, so Fold.tsx's
// row (always the whole content's height) would run on past it. Turned round
// mid-way, it goes back from where it had got to.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { dur, ease, reducedMotion } from "../../nebula/reducedMotion";

export function DockFold({
  className,
  line,
  unfolded = false,
  children,
}: {
  className?: string;
  /** What it says folded, and over the list while it's open. */
  line: ReactNode;
  /** Open to start with; changing it folds or unfolds it. */
  unfolded?: boolean;
  children: ReactNode;
}) {
  // Which way it's headed, and whether the content is there: it stays until it has folded away.
  const [open, setOpen] = useState(unfolded);
  const [held, setHeld] = useState(unfolded);
  const box = useRef<HTMLDetailsElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const from = useRef<{ height: number; opacity: string; transform: string } | null>(null);
  const moving = useRef<Animation[]>([]);

  const turn = (next: boolean) => {
    const el = box.current;
    if (!el || !inner.current || next === open) return;
    const now = getComputedStyle(inner.current);
    from.current = {
      height: el.offsetHeight,
      ...(held ? { opacity: now.opacity, transform: now.transform } : { opacity: "0", transform: "translateY(-4px)" }),
    };
    setOpen(next);
    if (next) setHeld(true);
  };

  const was = useRef(unfolded);
  useLayoutEffect(() => {
    if (was.current === unfolded) return;
    was.current = unfolded;
    turn(unfolded);
  }, [unfolded]);

  useLayoutEffect(() => {
    const el = box.current;
    const body = inner.current;
    const start = from.current;
    from.current = null;
    if (!el || !body || !start) return;
    for (const a of moving.current) a.cancel();
    const still = reducedMotion();
    const line = el.querySelector("summary")!.offsetHeight;
    // Under Reduce motion only the content fades: opening it's all there, shutting it goes once faded.
    const height = still || open ? el.offsetHeight : line;
    const ms = still ? dur("exit") : dur("layout");
    el.dataset.moving = "";
    const grow = el.animate({ height: [`${still ? height : start.height}px`, `${height}px`] }, { duration: ms, easing: ease("smooth"), fill: "forwards" });
    const fade = body.animate(
      { opacity: [start.opacity, open ? "1" : "0"], ...(!still && { transform: [start.transform, open ? "none" : "translateY(-4px)"] }) },
      { duration: open ? ms : dur("exit"), easing: ease("smooth"), fill: "forwards" },
    );
    moving.current = [grow, fade];
    grow.finished.then(
      () => {
        // Gone before its height is let go, or it would show whole for a frame.
        if (!open) flushSync(() => setHeld(false));
        delete el.dataset.moving;
        grow.cancel();
        fade.cancel();
      },
      () => {},
    );
  }, [open]);

  return (
    <details
      ref={box}
      className={`rd-open${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
      open={held}
      // Opened by something else (find in page): it's open, then.
      onToggle={(e) => e.currentTarget.open && !held && (setHeld(true), setOpen(true))}
    >
      {/* Stays at the top while the list scrolls, with Hide at the right to
          fold it from wherever you are. */}
      <summary
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          turn(!open);
        }}
      >
        {line}
        <span className="rd-open-fold" aria-hidden />
      </summary>
      <div ref={inner} inert={!open || undefined}>
        {children}
      </div>
    </details>
  );
}
