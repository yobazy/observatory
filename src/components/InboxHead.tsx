// The head of a card in Decisions (Inbox.tsx): the thread's name, where it
// is, how long it has waited, Later and Open thread.
import type { MutableRefObject, RefObject } from "react";
import { openLeadChat } from "../nebula/leadCalls";
import { flash, setState } from "../nebula/store";
import { backWhen } from "../nebula/laterTimes";
import { LaterMenu } from "./LaterMenu";
import { ThreadIcon } from "./DecisionDeck";
import { relativeTime, statusReason } from "../nebula/status";
import { reasonText } from "../nebula/programStatus";
import { dropTypedOn } from "../nebula/decisionStep";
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
}

/** A thread's name, where it is, how long it has waited, and a way in. */
export function ItemHead({ waiting, project, branch, keys, more = 0, onMore }: { waiting: Waiting; project: string; branch: string; keys: Keys; /** Decisions its earlier replies left open, under the card. */ more?: number; onMore?: () => void }) {
  const { agent, prompt, lead } = waiting;
  const at = since(waiting);
  // Why it waits, when its CLI said (programStatus.ts): needs permission, has a question, needs sign-in.
  const reason = statusReason(agent);
  return (
    <div className="inbox-head">
      <ThreadIcon agent={agent.id} />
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
        {more > 0 && (
          <button className="inbox-more" onClick={onMore} title="Earlier replies asked these, and they're still open. Go to them">
            {more} more from earlier
          </button>
        )}
      </div>
    </div>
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
