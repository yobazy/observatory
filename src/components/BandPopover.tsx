// What a button in the top band opens under itself: the live threads' "+N"
// (TopBand.tsx) and a thread's stages (StageLine.tsx). Kept inside the
// window; Esc or a click elsewhere closes it.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { POP_EXIT, useExit } from "./useExit";

/** `children` under `anchor`, their right edges in line unless `align` says
 *  left. */
export function BandPopover({
  anchor,
  align = "right",
  label,
  className,
  onClose,
  children,
}: {
  anchor: HTMLElement | null;
  align?: "left" | "right";
  label: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const pop = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useExit(pop, className, POP_EXIT);
  useLayoutEffect(() => {
    const el = pop.current;
    if (!el || !anchor) return;
    const a = anchor.getBoundingClientRect();
    // Its laid-out width: it opens scaled down, which its rect would have.
    const w = el.offsetWidth;
    const left = align === "left" ? a.left : a.right - w;
    setAt({ left: Math.max(8, Math.min(left, window.innerWidth - w - 8)), top: a.bottom + 6 });
    el.focus();
  }, [anchor, align]);
  useEffect(() => {
    const away = (e: Event) => {
      if (!pop.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
      anchor?.focus();
    };
    window.addEventListener("mousedown", away, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={pop}
      className={className}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      style={at ? { left: at.left, top: at.top } : { visibility: "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}
