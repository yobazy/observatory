import { useState, type ReactNode } from "react";

/** A line in the Read view that opens to what it folds, in a box that
 *  scrolls past 20rem: Claude's thinking, or the CLI's recap of a compacted
 *  conversation.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/messages/reasoning/NativeChatReasoningRow.tsx */
export function Fold({ line, children }: { line: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rd-thought">
      <button className={`rd-thought-line${open ? " is-open" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {line}
      </button>
      {open && (
        <div className="rd-thought-body" tabIndex={0}>
          {children}
        </div>
      )}
    </div>
  );
}
