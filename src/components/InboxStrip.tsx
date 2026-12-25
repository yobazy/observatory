// Decisions in a narrow window (Inbox.tsx): its list folds into one line over
// the card, saying where you are, and opens over it on a click, so the
// question keeps the room. Hidden where the list has a column of its own.
import { useEffect, useRef, type RefObject } from "react";
import { stepLabel, type Step } from "../nebula/decisionStep";

export function InboxStrip({ step, open, onOpen }: { step: Step; open: boolean; onOpen: (open: boolean) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} className="inbox-strip" aria-expanded={open} onClick={() => onOpen(!open)} title={open ? "Close the list (Esc)" : "Every decision waiting on you"}>
        <span className="inbox-strip-n">{stepLabel(step)}</span> <span className="inbox-strip-what">waiting on you</span>
        <svg width="10" height="10" viewBox="0 0 8 8" aria-hidden>
          <path d="M1.5 3 4 5.5 6.5 3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && <Close button={button} onClose={() => onOpen(false)} />}
    </>
  );
}

/** Esc, a press on the card, and room for its own column close it. */
function Close({ button, onClose }: { button: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // Widened till the list has its column back, there's nothing to close.
    const wide = new ResizeObserver(() => button.current?.offsetParent === null && close.current());
    if (button.current?.parentElement) wide.observe(button.current.parentElement);
    // Ahead of the page, which closes on Esc itself.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
      button.current?.focus();
    };
    document.addEventListener("keydown", esc, true);
    return () => {
      wide.disconnect();
      document.removeEventListener("keydown", esc, true);
    };
  }, [button]);
  return <div className="inbox-strip-shade" onMouseDown={onClose} />;
}
