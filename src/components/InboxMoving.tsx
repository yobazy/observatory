// The line above the card in Decisions (Inbox.tsx): the threads you answered
// from there in the last half hour, and how each is getting on.
import { useState } from "react";
import { useAppState } from "../nebula/store";
import { relativeTime } from "../nebula/status";
import type { Waiting } from "../nebula/decisions";
import type { Answer } from "../nebula/inboxAnswers";
import { openThread } from "./InboxHead";
import { recordResolved } from "./InboxRail";

/** Newest first. */
let moving: { id: string; at: number; queued: boolean }[] = [];
const MOVING_MS = 30 * 60_000;
/** How many show before "4 more". */
const SHOWN = 3;

/** A card answered from Decisions: into this line, and into Resolved. */
export function answered(w: Waiting, queued = false, answer: Answer | null = null) {
  moving = [{ id: w.agent.id, at: Date.now(), queued }, ...moving.filter((m) => m.id !== w.agent.id)].slice(0, 12);
  // A lead's are recorded by its desk, each with its question.
  if (!w.lead || w.prompt) recordResolved(w, answer);
}

/** Threads answered from here in the last half hour, and how each is
 *  getting on: working, asking again, or done. A click opens it. The newest
 *  few in one line, so the card under it stays where it was. */
export function Moving({ waiting }: { waiting: Waiting[] | null }) {
  const { agents } = useAppState();
  const [, bump] = useState(0);
  const [all, setAll] = useState(false);
  const now = Date.now();
  const recent = moving.filter((m) => now - m.at < MOVING_MS && agents[m.id] && !agents[m.id].archived);
  if (!recent.length) return null;
  return (
    <div className="inbox-moving" role="group" aria-label="Answered from here">
      <span className="inbox-moving-label">Answered</span>
      {(all ? recent : recent.slice(0, SHOWN)).map((m) => {
        const a = agents[m.id];
        // Until its status moves, it's still on the answer you just gave.
        const moved = a.status_changed_at > m.at;
        const asks = moved && waiting?.some((w) => w.agent.id === a.id);
        const [what, tone] = !moved
          ? [m.queued ? "queued" : "sent", "run"]
          : a.status === "running"
            ? ["working", "run"]
            : asks
              ? [a.status === "needs_feedback" ? "on a prompt" : "asks again", "wait"]
              : a.status === "finished"
                ? ["done", "done"]
                : ["stopped", "idle"];
        return (
          <button
            key={m.id}
            className={`inbox-moving-item is-${tone}`}
            onClick={() => openThread(a)}
            title={`Answered ${relativeTime(m.at) === "now" ? "just now" : `${relativeTime(m.at)} ago`}. Open ${a.name}`}
          >
            <span className="inbox-moving-dot" aria-hidden />
            {a.name} <span className="inbox-moving-what">{what}</span>
          </button>
        );
      })}
      {!all && recent.length > SHOWN && (
        <button className="link-btn" onClick={() => setAll(true)} title={recent.slice(SHOWN).map((m) => agents[m.id].name).join(", ")}>
          {recent.length - SHOWN} more
        </button>
      )}
      <button
        className="link-btn"
        onClick={() => {
          moving = [];
          bump((n) => n + 1);
        }}
        aria-label="Clear the answered threads from here"
      >
        Clear
      </button>
    </div>
  );
}
