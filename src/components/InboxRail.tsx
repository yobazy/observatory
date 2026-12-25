// The queue on the left of Decisions (Inbox.tsx), in its groups (Group.tsx):
// Open, Later, then a folded "Resolved · N" of what you answered here or in a
// thread's Read view in the last day (resolvedDecisions.ts), each showing its
// first few. The order the rows show in is the one "3 of 9 ‹ ›" and j/k step
// through.
import { withoutFences } from "../nebula/replyBlocks";
import { useMemo, type RefObject } from "react";
import { useAppState } from "../nebula/store";
import { relativeTime } from "../nebula/status";
import { draftStale, dropStale, firstQuestion, pickedWords, staleIn, type Answer } from "../nebula/inboxAnswers";
import { answeringOf, promptLine, type Resolved } from "../nebula/resolvedDecisions";
import { recordResolved as record, useResolved } from "../nebula/resolvedStore";
import type { Waiting } from "../nebula/decisions";
import { putOffs } from "../nebula/home/desk";
import { backWhen, stillOff } from "../nebula/home/later";
import { ListMotion } from "./ListMotion";
import { Group } from "./Group";
import { openThread } from "./InboxHead";
import { useTerminalAsk } from "./terminalAsk";
import "./inboxRail.css";

export const keyOf = (w: Waiting) => `${w.agent.id}:${w.prompt ? `p${w.agent.status_changed_at}` : w.n}`;

/** Rows a group shows before "Show N more". */
const LIMIT = 5;

/** A card answered from here, recorded as the Read view's answers are. */
export const recordResolved = (w: Waiting, answer: Answer | null) => record(answeringOf(w), answer);

export function InboxRail({
  rail,
  open,
  putOff,
  focus,
  held,
  answerOf,
  onPick,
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
  /** The one still here only because you're typing in it. */
  held: string | null;
  answerOf: (w: Waiting) => Answer;
  onPick: (key: string) => void;
  recommendable: number;
  onPickRecommended: () => void;
  ready: number;
  sendingAll: boolean;
  onSendAll: () => void;
}) {
  const state = useAppState();
  const done = useResolved();
  if (!open.length && !putOff.length && !done.length) return null;
  const projectOf = (w: Waiting) => state.projects[state.worktrees[w.agent.worktree_id]?.project_id ?? ""]?.name ?? "";
  const rows = (ws: readonly Waiting[], isLater: boolean) =>
    ws.map((w) => {
      const k = keyOf(w);
      return <RailRow key={k} k={k} waiting={w} project={projectOf(w)} answer={answerOf(w)} on={k === focus} held={k === held} isLater={isLater} onPick={() => onPick(k)} />;
    });
  // The card with the keys shows, even past the first few.
  const at = (ws: Waiting[]) => ws.findIndex((w) => keyOf(w) === focus);
  return (
    <nav className="inbox-rail" ref={rail} aria-label="Waiting threads">
      <ListMotion attr="key" />
      {(recommendable > 0 || ready > 0 || sendingAll) && (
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
          {(ready > 0 || sendingAll) && (
            <button className="btn btn-sm btn-primary" disabled={sendingAll} onClick={onSendAll} title="Send every card's answer at once (⇧↵), after a look at what each says">
              {sendingAll ? "Sending…" : `Send ${ready} ${ready === 1 ? "answer" : "answers"}`}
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
        <Group id="decisions.later" title="Later" items={putOff} limit={LIMIT} reveal={at(putOff)} className="inbox-group" hint="Put off with Later: here until each thread moves on">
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
  isLater,
  onPick,
}: {
  k: string;
  waiting: Waiting;
  project: string;
  answer: Answer;
  on: boolean;
  held: boolean;
  isLater: boolean;
  onPick: () => void;
}) {
  const { agent, card, prompt } = waiting;
  const q = firstQuestion(card);
  // Words for a question it no longer asks are no answer to this one.
  const old = !prompt && draftStale(card, waiting.n, answer);
  const said = prompt ? "" : pickedWords(card, { ...dropStale(answer, staleIn(card, waiting.n, answer)), ...(old ? { draft: "" } : {}) });
  const asks = card?.asks.length ?? 0;
  // Put off on Home: it stays here, saying when it's back there.
  const off = putOffs.use()[agent.id];
  const about = useMemo(() => (prompt ? promptLine(waiting.said, waiting.asked) : ""), [prompt, waiting.said, waiting.asked]);
  // The command or file it asks about, once its screen is read.
  const ask = useTerminalAsk(agent, prompt && !held);
  const line = prompt
    ? (ask ?? about)
    : q
      ? q.text
      : waiting.earlier.length
        ? "Decisions left open earlier"
        : (withoutFences(card?.asksNote ?? "").split("\n").find((l) => l.trim()) ?? "Waits on your reply").replace(/(\*\*|__|`)/g, "");
  return (
    <button
      className={`inbox-row${on ? " is-on" : ""}${isLater ? " is-later" : ""}`}
      data-key={k}
      aria-current={on || undefined}
      onClick={onPick}
      // Tabbing to a row shows its card; a click leaves the keys on the card.
      onFocus={onPick}
      onMouseDown={(e) => e.preventDefault()}
      title={q && q.more ? `${q.text}\n…and ${q.more} more` : line}
    >
      <span className="inbox-row-top">
        <span className="inbox-row-name">{agent.name}</span>
        {agent.status_changed_at > 0 && <span className="inbox-row-age">{relativeTime(agent.status_changed_at)}</span>}
      </span>
      <span className="inbox-row-q">{line}</span>
      {said && <span className="inbox-row-said" aria-label={`Your answer: ${said}`}>→ {said}</span>}
      <span className="inbox-row-meta">
        {project && <span>{project}</span>}
        {stillOff(off, waiting, Date.now()) && (
          <span className="inbox-row-tag" title="You put it off on Home. It can still be answered here">
            Home {backWhen(off.until, new Date())}
          </span>
        )}
        {held ? (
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
