// The status bar's parts every item uses (StatusBar.tsx): the readout button,
// the popover it opens above itself, and the popover's heading.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { POP_EXIT, useExit } from "./useExit";

export const ItemContext = createContext<{ open: boolean; toggle: () => void; close: () => void; anchor: RefObject<HTMLDivElement | null> }>({
  open: false,
  toggle: () => {},
  close: () => {},
  anchor: { current: null },
});

/** The readout button and, while open, its popover. */
export function Item({
  icon,
  label,
  title,
  tone,
  popClass,
  children,
}: {
  icon?: ReactNode;
  label: ReactNode;
  title: string;
  tone?: string;
  popClass?: string;
  children: ReactNode;
}) {
  const { open, toggle, close, anchor } = useContext(ItemContext);
  return (
    <>
      <button className={`status-item${tone ? ` is-${tone}` : ""}${open ? " is-open" : ""}`} onClick={toggle} title={title} aria-expanded={open}>
        {icon != null && (
          <span className="status-icon" aria-hidden>
            {icon}
          </span>
        )}
        <span className="status-label">{label}</span>
      </button>
      {open && (
        <Popover anchor={anchor} onClose={close} className={popClass}>
          {children}
        </Popover>
      )}
    </>
  );
}

/** Fixed above its item, kept inside the window; Esc or a click elsewhere
 *  closes it. */
export function Popover({ anchor, onClose, className, children }: { anchor: RefObject<HTMLDivElement | null>; onClose: () => void; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState<number | null>(null);
  useExit(box, `status-pop ${className ?? ""}`, POP_EXIT);
  useLayoutEffect(() => {
    const a = anchor.current?.getBoundingClientRect();
    const w = box.current?.offsetWidth ?? 0;
    if (a) setLeft(Math.max(8, Math.min(a.left, window.innerWidth - w - 8)));
  }, [anchor]);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", away, true);
    window.addEventListener("keydown", esc);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("keydown", esc);
      window.removeEventListener("blur", onClose);
    };
  }, [anchor, onClose]);
  return (
    <div className={`status-pop${className ? ` ${className}` : ""}`} ref={box} role="dialog" style={{ left: left ?? 0, visibility: left === null ? "hidden" : undefined }}>
      {children}
    </div>
  );
}

export function PopHead({ children }: { children: ReactNode }) {
  return <h3 className="status-pop-head">{children}</h3>;
}
