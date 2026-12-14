// The app's small state marks, drawn one way: ✓ worked, ✕ failed, a dot
// for a question waiting on you, a small one for still running, a clock for
// something scheduled. Each is a
// 10px SVG in its tone's color (styles.css .mark), so a line's words keep the
// text's color and the mark carries the state. Empty is an empty state built
// from one: a mark, one short line, and the next step as one link.
import type { ReactNode } from "react";

/** New task from anywhere, for an empty state's next step: App opens the
 *  box, as ⌘N does. */
export const NEW_TASK = "observatory:new-task";
export const newTask = () => window.dispatchEvent(new Event(NEW_TASK));

export type MarkKind = "good" | "bad" | "ask" | "pending" | "clock" | "none";

const PATHS: Record<Exclude<MarkKind, "none">, ReactNode> = {
  good: <path d="M2 5.4 4.1 7.5 8.2 2.8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />,
  bad: <path d="m2.6 2.6 4.8 4.8m0-4.8L2.6 7.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />,
  ask: <circle cx="5" cy="5" r="2.6" fill="currentColor" />,
  pending: <circle cx="5" cy="5" r="1.7" fill="currentColor" />,
  clock: (
    <>
      <circle cx="5" cy="5" r="4.1" fill="none" stroke="currentColor" strokeWidth="1.1" />
      <path d="M5 2.9V5l1.5 1" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    </>
  ),
};

/** A tone as its mark; nothing for a tone without one. */
export function ToneMark({ tone }: { tone: string | null | undefined }) {
  if (!tone || !(tone in PATHS)) return null;
  return (
    <svg className={`mark is-${tone}`} viewBox="0 0 10 10" aria-hidden>
      {PATHS[tone as keyof typeof PATHS]}
    </svg>
  );
}

/** An empty state: a mark, one short line, and at most one next step. The
 *  longer why goes on hover. `slot` draws it as a dashed place where a card
 *  would sit (a board's empty column). */
export function Empty({
  mark = "none",
  line,
  action,
  title,
  slot,
  className,
  as: Tag = "p",
}: {
  mark?: MarkKind;
  line: ReactNode;
  action?: { label: string; keys?: string; run: () => void };
  title?: string;
  slot?: boolean;
  /** Where it sits, for its padding (insp-empty in the inspector). */
  className?: string;
  as?: "p" | "li" | "div";
}) {
  return (
    <Tag className={`empty${slot ? " is-slot" : ""}${className ? ` ${className}` : ""}`} title={title}>
      <ToneMark tone={mark === "none" ? null : mark} />
      <span className="empty-line">{line}</span>
      {action && (
        <button className="link-btn empty-act" onClick={action.run}>
          {action.label}
          {action.keys && <kbd>{action.keys}</kbd>}
        </button>
      )}
    </Tag>
  );
}
