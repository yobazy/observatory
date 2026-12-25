// The foot of Decisions (Inbox.tsx): what didn't reach its thread, till it's
// dealt with, then the threads you answered from there in the last half hour,
// and how each is getting on.
import { useState } from "react";
import { useAppState } from "../nebula/store";
import { relativeTime } from "../nebula/status";
import type { Waiting } from "../nebula/decisions";
import { underWay } from "../nebula/answerOut";
import { clearLately, latelySent, noteArrived, showCard, takeWords, useLostWords, useOuts } from "../nebula/answerSend";
import { openThread } from "./InboxHead";
import { keyOf, recordResolved } from "./InboxRail";

const MOVING_MS = 30 * 60_000;
/** How many show before "4 more". */
const SHOWN = 3;

/** A terminal's choice made from Decisions: into this line, and into Resolved. */
export function answered(w: Waiting) {
  noteArrived(w.agent.id);
  recordResolved(w, null);
}

/** Threads answered from here in the last half hour, and how each is
 *  getting on: working, asking again, or done. A click opens it. The newest
 *  few in one line, so the card under it stays where it was. */
export function Moving({ waiting, focus }: { waiting: Waiting[] | null; /** The card on screen, which says itself that its answer didn't arrive. */ focus: string | null }) {
  const { agents } = useAppState();
  const [, bump] = useState(0);
  const [all, setAll] = useState(false);
  const now = Date.now();
  const outs = useOuts();
  const going = Object.values(outs).sort((a, b) => b.at - a.at).map((h) => ({ id: h.agent, at: h.at, out: h }));
  const words = useLostWords();
  const recent = [...going, ...latelySent().filter((m) => !outs[m.id] && now - m.at < MOVING_MS).map((m) => ({ ...m, out: undefined }))].filter((m) => {
    if (!agents[m.id] || agents[m.id].archived || words[m.id]) return false;
    // Those that didn't arrive go first, below.
    const lost = m.out && !underWay(m.out.phase) && m.out.phase !== "queued";
    return !lost;
  });
  const missing = [
    ...Object.entries(words).map(([id, w]) => ({ id, at: w.at, what: "didn't get what you wrote", show: () => (takeWords(id), openThread(agents[id])), title: "Your words are kept. Open its thread with them in the reply box" })),
    ...Object.values(outs)
      .filter((h) => !underWay(h.phase) && h.phase !== "queued" && h.key !== focus)
      .map((h) => ({ id: h.agent, at: h.at, what: "didn't get your answer", show: () => (waiting?.some((w) => keyOf(w) === h.key) ? showCard(h.agent) : openThread(agents[h.agent])), title: `${h.why ?? "It didn't go"}. Show it` })),
  ].filter((m) => agents[m.id] && !agents[m.id].archived);
  if (!recent.length && !missing.length) return null;
  return (
    <div className="inbox-moving" role="group" aria-label="Answered from here">
      {missing.map((m) => (
        <span key={m.id} role="alert">
          <button className="inbox-missing" onClick={m.show} title={m.title}>
            <b>{agents[m.id].name}</b> {m.what} <span>Show</span>
          </button>
        </span>
      ))}
      {(all ? recent : recent.slice(0, SHOWN)).map((m) => {
        const a = agents[m.id];
        // Until its status moves, it's still on the answer you just gave.
        const moved = a.status_changed_at > m.at;
        const asks = moved && waiting?.some((w) => w.agent.id === a.id);
        const [what, tone] = m.out
          ? [m.out.phase === "queued" ? "queued" : "sending", "going"]
          : !moved
          ? ["has it", "run"]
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
            title={m.out ? `On its way to ${a.name}` : `Answered ${relativeTime(m.at) === "now" ? "just now" : `${relativeTime(m.at)} ago`}. Open ${a.name}`}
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
      {recent.length > 0 && <button
        className="link-btn"
        onClick={() => {
          clearLately();
          bump((n) => n + 1);
        }}
        aria-label="Clear the answered threads from here"
      >
        Clear
      </button>}
    </div>
  );
}
