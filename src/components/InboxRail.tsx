// The queue on the left of Decisions (Inbox.tsx), in its groups (Group.tsx):
// Open, Later, then a folded "Resolved · N" of what you answered here or in a
// thread's Read view in the last day (resolvedDecisions.ts), each showing its
// first few. The order the rows show in is the one "3 of 9 ‹ ›" and j/k step
// through.
import { type RefObject } from "react";
import { useAppState, type State } from "../nebula/store";
import { relativeTime } from "../nebula/status";
import { draftStale, dropStale, firstQuestion, pickedWords, staleIn, type Answer } from "../nebula/inboxAnswers";
import { answeringOf, type Resolved } from "../nebula/resolvedDecisions";
import { recordResolved as record, useResolved } from "../nebula/resolvedStore";
import type { Waiting } from "../nebula/decisions";
import { since } from "../nebula/waiting";
import { ListMotion } from "./ListMotion";
import { Group } from "./Group";
import { openThread } from "./InboxHead";
import { useAskedLine } from "./askedLine";
import { useOuts } from "../nebula/answerSend";
import { backWhen } from "../nebula/laterTimes";
import type { Later } from "../nebula/laterStore";
import "./inboxRail.css";

export const keyOf = (w: Waiting) => `${w.agent.id}:${w.prompt ? `p${w.agent.status_changed_at}` : w.n}`;

/** Its project; a lead's with its machine too, as a project can have a lead on each. */
export function projectLine(s: Pick<State, "projects" | "worktrees" | "machineOf">, w: Waiting): string {
  const name = s.projects[s.worktrees[w.agent.worktree_id]?.project_id ?? ""]?.name ?? "";
  const at = w.lead && s.machineOf[w.agent.id];
  return at ? `${name} on ${at}` : name;
}

/** Rows a group shows before "Show N more". */
const LIMIT = 5;

/** A card answered from here, recorded as the Read view's answers are. */
export const recordResolved = (w: Waiting, answer: Answer | null) => record(answeringOf(w), answer);

export function InboxRail({
  rail,
  open,
  putOff,
  focus,
  later,
  held,
  answerOf,
  onPick,
  onChosen,
  recommendable,
  onPickRecommended,
  ready,
  sendingAll,
  onSendAll,
}: {
  rail: RefObject<HTMLElement | null>;
  /** The cards in the list and those put off, leaving ones left out, in order. */
  open: Waiting[];
  putOff: Waiting[];
  focus: string | null;
  later: Later;
  /** The one still here only because you're typing in it. */
  held: string | null;
  answerOf: (w: Waiting) => Answer;
  onPick: (key: string) => void;
  /** A row was clicked, not only reached with Tab: a list that's open over the card goes. */
  onChosen: () => void;
  recommendable: number;
  onPickRecommended: () => void;
  ready: number;
  sendingAll: boolean;
  onSendAll: () => void;
}) {
  const state = useAppState();
  const done = useResolved();
  if (!open.length && !putOff.length && !done.length) return null;
  const projectOf = (w: Waiting) => projectLine(state, w);
  const rows = (ws: readonly Waiting[], isLater: boolean) =>
    ws.map((w) => {
      const k = keyOf(w);
      return <RailRow key={k} k={k} waiting={w} project={projectOf(w)} answer={answerOf(w)} on={k === focus} held={k === held} until={isLater ? later.until(k) : null} back={later.back(k)} onPick={() => onPick(k)} onChosen={onChosen} />;
    });
  // The card with the keys shows, even past the first few.
  const at = (ws: Waiting[]) => ws.findIndex((w) => keyOf(w) === focus);
  return (
    <nav className="inbox-rail" ref={rail} aria-label="Waiting threads">
      <ListMotion attr="key" />
      {(recommendable > 0 || ready > 1 || sendingAll) && (
        <div className="inbox-rail-actions">
          {recommendable > 0 && (
            <button
              className="btn btn-sm"
              onClick={onPickRecommended}
              title="On every card you haven't started, pick what its reply recommends (⇧R). Nothing is sent until you send it, and Undo takes the picks back"
            >
              Pick recommended · {recommendable}
            </button>
          )}
          {/* One answer goes with its card's Send. */}
          {(ready > 1 || sendingAll) && (
            <button className="btn btn-sm" disabled={sendingAll} onClick={onSendAll} title="Send every card's answer at once (⇧↵), after a look at what each says">
              {sendingAll ? "Sending…" : `Send ${ready} answers`}
            </button>
          )}
        </div>
      )}
      {open.length > 0 && (
        <Group id="decisions.open" title="Open" items={open} limit={LIMIT} reveal={at(open)} className="inbox-group">
          {(ws) => rows(ws, false)}
        </Group>
      )}
      {putOff.length > 0 && (
        <Group id="decisions.later" title="Later" items={putOff} limit={LIMIT} reveal={at(putOff)} className="inbox-group" hint="Put off until the time each one says, or until its thread asks something else">
          {(ws) => rows(ws, true)}
        </Group>
      )}
      {done.length > 0 && (
        <Group id="decisions.resolved" title="Resolved" items={done} limit={LIMIT} folded className="inbox-group" hint="What you answered in the last 24 hours, here or in a thread">
          {(rs) => rs.map((r) => <ResolvedRow key={`${r.id}@${r.at}`} r={r} />)}
        </Group>
      )}
    </nav>
  );
}

/** One waiting thread in the queue: its name, its first question, and
 *  what you've picked on it so far. */
function RailRow({
  k,
  waiting,
  project,
  answer,
  on,
  held,
  until,
  back,
  onPick,
  onChosen,
}: {
  k: string;
  waiting: Waiting;
  project: string;
  answer: Answer;
  on: boolean;
  held: boolean;
  /** Put off until then. */
  until: string | null;
  back: boolean;
  onPick: () => void;
  onChosen: () => void;
}) {
  const { agent, card, prompt } = waiting;
  const q = firstQuestion(card);
  // Words for a question it no longer asks are no answer to this one.
  const old = !prompt && draftStale(card, waiting.n, answer);
  const said = prompt ? "" : pickedWords(card, { ...dropStale(answer, staleIn(card, waiting.n, answer)), ...(old ? { draft: "" } : {}) });
  const asks = card?.asks.length ?? 0;
  const line = useAskedLine(waiting, held);
  const out = useOuts()[agent.id];
  const lost = out?.key === k && (out.phase === "failed" || out.phase === "unknown");
  return (
    <button
      className={`inbox-row${on ? " is-on" : ""}${until ? " is-later" : ""}`}
      data-key={k}
      aria-current={on || undefined}
      onClick={() => (onPick(), onChosen())}
      // Tabbing to a row shows its card; a click leaves the keys on the card.
      onFocus={onPick}
      onMouseDown={(e) => e.preventDefault()}
      title={q && q.more ? `${q.text}\n…and ${q.more} more` : line}
    >
      <span className="inbox-row-top">
        <span className="inbox-row-name">{agent.name}</span>
        {since(waiting) > 0 && <span className="inbox-row-age">{relativeTime(since(waiting))}</span>}
      </span>
      <span className="inbox-row-q">{line}</span>
      {said && <span className="inbox-row-said" aria-label={`Your answer: ${said}`}>→ {said}</span>}
      <span className="inbox-row-meta">
        {project && <span>{project}</span>}
        {lost ? (
          <span className="inbox-row-tag is-lost">didn't arrive</span>
        ) : until ? (
          <span className="inbox-row-tag">back {backWhen(until, new Date())}</span>
        ) : back ? (
          <span className="inbox-row-tag is-back">back from Later</span>
        ) : held ? (
          <span className="inbox-row-tag">moved on</span>
        ) : prompt ? (
          line.endsWith("in its terminal") ? null : <span className="inbox-row-tag is-prompt">terminal</span>
        ) : old ? (
          <span className="inbox-row-tag" title="What you wrote was for an earlier question. It's still in its box">earlier draft</span>
        ) : said ? null : asks > 1 ? (
          <span className="inbox-row-tag">{asks} decisions</span>
        ) : null}
      </span>
    </button>
  );
}

/** A decision you answered: what it asked and what you said. A click
 *  opens its thread, while it's still there. */
function ResolvedRow({ r }: { r: Resolved }) {
  const agent = useAppState().agents[r.id];
  return (
    <button
      className="inbox-row is-resolved"
      data-key={`resolved:${r.id}@${r.at}`}
      disabled={!agent}
      onClick={() => agent && openThread(agent)}
      title={agent ? `Answered ${new Date(r.at).toLocaleString()}. Open ${agent.name}` : "Its thread is gone"}
    >
      <span className="inbox-row-top">
        <span className="inbox-row-name">{agent?.name ?? r.name}</span>
        <span className="inbox-row-age">{relativeTime(r.at)}</span>
      </span>
      <span className="inbox-row-q">{r.question}</span>
      {r.said && <span className="inbox-row-said" aria-label={`You answered: ${r.said}`}>→ {r.said}</span>}
    </button>
  );
}
