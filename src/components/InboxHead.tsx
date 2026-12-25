// The head of a card in Decisions (Inbox.tsx): the thread's name, where it
// is, how long it has waited, Later and Open thread, and on the open card
// "3 of 9 ‹ ›" to step through the list without it (decisionStep.ts).
import type { MutableRefObject, RefObject } from "react";
import { openLeadChat } from "../nebula/leadCalls";
import { flash, setState } from "../nebula/store";
import { backWhen } from "../nebula/laterTimes";
import { LaterMenu } from "./LaterMenu";
import { relativeTime, statusReason } from "../nebula/status";
import { reasonText } from "../nebula/programStatus";
import { dropTypedOn, stepLabel, type Step } from "../nebula/decisionStep";
import type { Agent } from "../nebula/types";
import { since, type Waiting } from "../nebula/waiting";
import "./decisionStep.css";

/** What the focused card does with a key; true when it used it. */
export type KeyHandler = (e: KeyboardEvent) => boolean;
/** Each card's say in the keys, and whether it's the one they go to. */
export interface Keys {
  focused: boolean;
  /** Its thread moved on, and it's still here because you were typing in it. */
  held: boolean;
  handler: MutableRefObject<KeyHandler | null>;
  /** The time it's put off until; null when it isn't. */
  later: string | null;
  /** It was put off, and its time has come. */
  back: boolean;
  /** Put it off until then, or bring it back with null. */
  onLater: (until: string | null) => void;
  /** Its Later button, for the key that opens it. */
  laterButton: RefObject<HTMLButtonElement | null>;
  /** Where the open card stands in the list, and a way to the next; null on the others. */
  step: Step | null;
  onStep: (key: string) => void;
}

/** A thread's name, where it is, how long it has waited, and a way in. */
export function ItemHead({ waiting, project, branch, keys }: { waiting: Waiting; project: string; branch: string; keys: Keys }) {
  const { agent, prompt, lead } = waiting;
  const at = since(waiting);
  // Why it waits, when its CLI said (programStatus.ts): needs permission, has a question, needs sign-in.
  const reason = statusReason(agent);
  return (
    <div className="inbox-head">
      <span className="inbox-name" title={agent.name}>
        {agent.name}
      </span>
      <span className="inbox-head-acts">
        {keys.later ? (
          <button ref={keys.laterButton} className="btn btn-sm inbox-later-btn" onClick={() => keys.onLater(null)} aria-label={`Bring ${agent.name} back`} title="Back into the list now (l)">
            Bring back
          </button>
        ) : (
          !keys.held && <LaterMenu button={keys.laterButton} name={agent.name} onLater={keys.onLater} />
        )}
        <button className="btn btn-sm" onClick={() => openWaiting(waiting)} aria-label={`Open ${agent.name}`} title={`${lead ? "Open its desk" : "Open its thread"} (o)`}>
        {lead ? "Open its desk" : "Open thread"}
        </button>
      </span>
      {keys.step && keys.step.of > 1 && <Stepper step={keys.step} onStep={keys.onStep} />}
      <div className="inbox-where">
        {project && <span className="inbox-project">{project}</span>}
        {branch && (
          <span className="inbox-branch" title={`On branch ${branch}`}>
            {branch}
          </span>
        )}
        {keys.later && <span className="inbox-kind is-off">back {backWhen(keys.later, new Date())}</span>}
        {keys.back && <span className="inbox-kind is-back">back from Later</span>}
        {prompt && !keys.held && <span className="inbox-kind">in its terminal</span>}
        {reason && !keys.held && <span className="inbox-kind">{reasonText(reason)}</span>}
        {!keys.held && at > 0 && (
          <span className="inbox-age" title={`Waiting since ${new Date(at).toLocaleString()}`}>
            waiting {relativeTime(at)}
          </span>
        )}
      </div>
    </div>
  );
}

/** "3 of 9 ‹ ›": the open card's place, and the cards either side of it in
 *  the list's order. At an end its button greys out. */
function Stepper({ step, onStep }: { step: Step; onStep: (key: string) => void }) {
  const go = (key: string | null) => key && onStep(key);
  return (
    <span className="inbox-step" role="group" aria-label="Step through decisions">
      <span className="inbox-step-count" aria-live="polite">
        {stepLabel(step)}
      </span>
      {/* Pressing keeps the keys where they were, as the list's rows do. */}
      <button className="icon-btn inbox-step-btn" disabled={!step.prev} onMouseDown={(e) => e.preventDefault()} onClick={() => go(step.prev)} aria-label="Previous decision" title="Previous (k)">
        <StepChevron flip={false} />
      </button>
      <button className="icon-btn inbox-step-btn" disabled={!step.next} onMouseDown={(e) => e.preventDefault()} onClick={() => go(step.next)} aria-label="Next decision" title="Next (j)">
        <StepChevron flip />
      </button>
    </span>
  );
}

function StepChevron({ flip }: { flip: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden style={flip ? { transform: "rotate(180deg)" } : undefined}>
      <path d="M10 3.5 5.5 8 10 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Open thread by its key: words still being typed don't follow it there. */
export function openByKey(w: Waiting) {
  dropTypedOn(window, () => flash("Still typing as it opened, so that wasn't sent. Pause, then type.", 4000));
  openWaiting(w);
}

/** Open what a card is from: its thread, or its lead's chat with its desk. */
export const openWaiting = (w: Waiting) => (w.lead ? openLeadChat(w.agent.id) : openThread(w.agent));

export function openThread(agent: Agent) {
  setState((s) => ({
    view: "sessions",
    selectedProject: s.worktrees[agent.worktree_id]?.project_id ?? s.selectedProject,
    selectedSession: { Agent: agent.id },
  }));
}
