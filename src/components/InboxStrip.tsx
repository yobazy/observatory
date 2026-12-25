// Decisions' place in its band (Inbox.tsx): how many are left as a slim row
// of marks, each a way to that one, and the count, which opens the whole
// list (InboxRail.tsx) over the page. The question has the rest of it.
import { useEffect, useRef, type RefObject } from "react";
import { stepLabel, type Step } from "../nebula/decisionStep";

export interface Mark {
  key: string;
  /** Its thread and what it asks. */
  title: string;
  /** Answered here and not sent; didn't arrive. */
  is: "" | "ready" | "lost";
}
/** More than this and the marks are too thin to press: the count has it. */
const MARKS = 24;

export function InboxStrip({ step, marks, open, onOpen, onGo, title }: { step: Step; marks: Mark[]; open: boolean; onOpen: (open: boolean) => void; onGo: (key: string, stepped: boolean) => void; title: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const arrow = (to: string | null, label: string, key: string, d: string) => (
    // Pressing keeps the keys where they were, as the list's rows do.
    <button className="icon-btn inbox-step-btn" disabled={!to} onMouseDown={(e) => e.preventDefault()} onClick={() => to && onGo(to, true)} aria-label={label} title={`${label.split(" ")[0]} (${key})`}>
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
        <path d={d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
  return (
    <div className="inbox-strip" role="group" aria-label="Decisions waiting">
      {arrow(step.prev, "Previous decision", "k", "M10 3.5 5.5 8 10 12.5")}
      {marks.length > 1 && marks.length <= MARKS && (
        <span className="inbox-marks">
          {marks.map((m) => (
            <button key={m.key} className={`${m.key === step.key ? "is-on" : ""}${m.is ? ` is-${m.is}` : ""}`} tabIndex={-1} aria-hidden onMouseDown={(e) => e.preventDefault()} onClick={() => onGo(m.key, false)} title={m.title} />
          ))}
        </span>
      )}
      <button ref={button} className="inbox-count" aria-expanded={open} onClick={() => onOpen(!open)} title={open ? "Close the list (Esc)" : `${title}. Show the list`}>
        {stepLabel(step)}
        <svg width="9" height="9" viewBox="0 0 8 8" aria-hidden>
          <path d="M1.5 3 4 5.5 6.5 3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {arrow(step.next, "Next decision", "j", "M6 3.5 10.5 8 6 12.5")}
      {open && <CloseOnEsc button={button} onClose={() => onOpen(false)} />}
    </div>
  );
}

export function CloseOnEsc({ button, onClose }: { button?: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // Ahead of the page, which closes on Esc itself.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
      button?.current?.focus();
    };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [button]);
  return null;
}
