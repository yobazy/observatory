// The app's small state marks, drawn one way: ✓ worked, ✕ failed, a dot
// for a question waiting on you, a small one for still running, a clock for
// something scheduled. Each is a
// 10px SVG in its tone's color (styles.css .mark), so a line's words keep the
// text's color and the mark carries the state. Empty is an empty state: the
// page's icon (EmptyIcons.tsx), one sentence on what goes there, and the next
// step as one button. The push arrow and the changed-files page are here too,
// so they're drawn one way.
import { useEffect, type ReactNode } from "react";
import { mainOnly } from "../nebula/mainOnly";
import type { AgentKind } from "../nebula/types";
import { EmptyIcon, type EmptyIconName } from "./EmptyIcons";

/** What App's New task box opens on: a worktree that's there, a task begun. */
type Seed = { task: string; kind: AgentKind };
type Open = (worktree?: string, seed?: Seed, workspace?: string) => void;
type At = { worktree: string; seed?: Seed; workspace?: string };

/** New task from anywhere, for an empty state's next step: App opens the
 *  box, as ⌘N does. */
const NEW_TASK = "observatory:new-task";
const askNewTask = mainOnly("new task", (at: At | null) =>
  window.dispatchEvent(new CustomEvent(NEW_TASK, { detail: at })),
);
export const newTask = () => askNewTask(null);
/** The same box on a worktree that's there already, with the task begun. */
export const newTaskIn = (worktree: string, seed: Seed) => askNewTask({ worktree, seed });
/** The same box for a thread that joins a workspace (workspaceStore.ts). */
export const newTaskFor = (worktree: string, workspace: string) => askNewTask({ worktree, workspace });

/** App opens the box when it's asked for elsewhere. */
export function useNewTaskAsked(open: Open) {
  useEffect(() => {
    const on = (e: Event) => {
      const at = (e as CustomEvent<At | null>).detail;
      open(at?.worktree, at?.seed, at?.workspace);
    };
    window.addEventListener(NEW_TASK, on);
    return () => window.removeEventListener(NEW_TASK, on);
  }, [open]);
}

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

/** An empty state: an icon, one sentence (under 100 characters) on what
 *  will show here and why, and at most one next step, as a button. `mark`
 *  tones the icon (a ✓'s green for good news); without an icon the mark
 *  stands alone. The longer why goes on hover. `slot` draws it as a dashed
 *  place where a card would sit (a board's empty column). tests/emptyStates
 *  holds every call to this. */
export function Empty({
  icon,
  mark = "none",
  line,
  action,
  title,
  slot,
  className,
  as: Tag = "p",
}: {
  icon?: EmptyIconName;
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
    <Tag className={`empty${icon ? " has-icon" : ""}${slot ? " is-slot" : ""}${className ? ` ${className}` : ""}`} title={title}>
      {icon ? <EmptyIcon name={icon} tone={mark === "none" ? undefined : mark} /> : <ToneMark tone={mark === "none" ? null : mark} />}
      <span className="empty-line">{line}</span>
      {action && (
        <button className="btn btn-sm empty-act" onClick={action.run}>
          {action.label}
          {action.keys && <kbd>{action.keys}</kbd>}
        </button>
      )}
    </Tag>
  );
}

/** The one push arrow: bare, a push that's done; in a chip with a count,
 *  commits still to push (or, pointing down, to pull). */
export function PushGlyph({ down }: { down?: boolean }) {
  return (
    <svg className="glyph" width="10" height="10" viewBox="0 0 10 10" aria-hidden style={down ? { transform: "rotate(180deg)" } : undefined}>
      <path d="M5 8.6V1.6M2.2 4.2 5 1.4l2.8 2.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The one changed-files glyph: a page with its corner turned. */
export function FileGlyph() {
  return (
    <svg className="glyph" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M2.2 1.2h3.6l2 2v5.6H2.2zM5.6 1.4v2h2" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
    </svg>
  );
}

// Loading to content (Loaded.tsx), beside the empty state it often stands in for.
export { Pending, useLoadPhase } from "./Loaded";
