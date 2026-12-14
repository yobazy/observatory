// A subagent as a row under the run that sent it, and its mark.
import { useState } from "react";
import { stateLine, subagentClock, tokensLine, type Subagent, type SubagentState } from "../../nebula/subagents";
import { useNow } from "./useNow";
import { Md } from "./Md";

/** What a subagent was asked, folded to a line like thinking is: the
 *  prompts are long, and written for it, not for you. */
export function SubagentPrompt({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rd-thought rd-sub-prompt">
      <button className={`rd-thought-line${open ? " is-open" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        What it was asked
      </button>
      {open && (
        <div className="rd-thought-body" tabIndex={0}>
          <Md text={text} />
        </div>
      )}
    </div>
  );
}

/** A subagent's mark: a turning ring while it runs (a dotted one when
 *  motion is reduced), a check when done, a cross when it failed, a bar when
 *  it stopped without word back. Drawn like the todo marks. */
export function SubagentMark({ state }: { state: SubagentState }) {
  return (
    <svg className={`rd-sub-mark is-${state}`} width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      {state === "running" ? (
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray="13 26.3" strokeLinecap="round" />
      ) : (
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.3" />
      )}
      {state === "done" && (
        <path d="M5.2 8.3l1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      )}
      {state === "failed" && <path d="M6 6l4 4M10 6l-4 4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />}
      {state === "stopped" && <path d="M5.5 8h5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />}
    </svg>
  );
}

/** How long a subagent has run, ticking while it does, and what it spent.
 *  The ticking digits stay out of what a screen reader announces. */
export function SubagentFacts({ sub, kind = true }: { sub: Subagent; kind?: boolean }) {
  const running = sub.state === "running";
  const time = subagentClock(sub, useNow(running));
  return (
    <span className="rd-sub-facts">
      {kind && sub.kind && <span className="rd-sub-kind">{sub.kind}</span>}
      {time && <span aria-hidden={running || undefined}>{time}</span>}
      {sub.tokens !== undefined && <span>{tokensLine(sub.tokens)}</span>}
    </span>
  );
}

/** A subagent as a row: how it's going, what it was sent to do, its kind,
 *  how long it's run and what it spent. A click opens what it did.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/subagents/NativeChatSubagentRun.tsx,
 *  src/renderer/src/components/native-chat/subagents/NativeChatSubagentHead.tsx */
export function SubagentRow({ sub, onOpen }: { sub: Subagent; onOpen?: (sub: Subagent) => void }) {
  const inner = (
    <>
      <SubagentMark state={sub.state} />
      <span className="sr-only">{stateLine(sub)}: </span>
      <span className="rd-sub-about">{sub.about}</span>
      <SubagentFacts sub={sub} />
      {onOpen && (
        <svg className="rd-sub-open" width="12" height="12" viewBox="0 0 16 16" aria-hidden>
          <path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </>
  );
  return onOpen ? (
    <button type="button" className={`rd-sub is-${sub.state}`} onClick={() => onOpen(sub)} title="Open what this subagent did">
      {inner}
    </button>
  ) : (
    <div className={`rd-sub is-${sub.state}`}>{inner}</div>
  );
}
