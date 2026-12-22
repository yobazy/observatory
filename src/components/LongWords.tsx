// A long message of yours in a lead's chat (a dictated one, usually): its
// first ten lines, and the rest on a click, so it doesn't fill the page.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function LongWords({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 4);
  }, [children, open]);
  return (
    <>
      <div ref={box} className={open ? undefined : "chat-long"}>
        {children}
      </div>
      {long && (
        <button type="button" className="link-btn chat-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}
