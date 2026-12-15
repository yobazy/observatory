// The queue on the left of Decisions (Inbox.tsx), in its groups (Group.tsx):
// Open, Later, then a folded "Resolved · N" of what you answered here in the
// last day (resolvedDecisions.ts), each showing its first few. The order the
// rows show in is the one "3 of 9 ‹ ›" and j/k step through.
import { useEffect, useMemo, useState, type RefObject } from "react";
import { useAppState } from "../nebula/store";
import { CATCH_UP, readCard } from "../nebula/replycard";
import { relativeTime } from "../nebula/status";
import { dropStale, firstQuestion, pickedWords, staleIn, type Answer } from "../nebula/inboxAnswers";
import { readResolved, resolvedSince, withResolved, type Resolved } from "../nebula/resolvedDecisions";
import type { Waiting } from "../nebula/decisions";
import { ListMotion } from "./ListMotion";
import { Group } from "./Group";
import { openThread } from "./InboxHead";
import "./inboxRail.css";

export const keyOf = (w: Waiting) => `${w.agent.id}:${w.prompt ? `p${w.agent.status_changed_at}` : w.n}`;

/** Rows a group shows before "Show N more". */
const LIMIT = 5;

const RESOLVED_KEY = "observatory.decisions.resolved";
let resolved: Resolved[] | null = null;
const listeners = new Set<() => void>();

function stored(): Resolved[] {
  if (resolved === null)
    try {
      resolved = readResolved(localStorage.getItem(RESOLVED_KEY));
    } catch {
      resolved = [];
    }
  return resolved;
}

/** A card answered from here: what it asked and what you said. */
export function recordResolved(w: Waiting, answer: Answer | null) {
  const now = Date.now();
  const q = firstQuestion(w.card);
  const question = w.prompt ? promptLine(w.said, w.asked) : (q?.text ?? (w.earlier.length ? "Decisions left open earlier" : "Waits on your reply"));
  const said = w.prompt || !answer ? "" : pickedWords(w.card, answer);
  resolved = withResolved(stored(), { id: w.agent.id, name: w.agent.name, question, said, at: now }, now);
  try {
    localStorage.setItem(RESOLVED_KEY, JSON.stringify(resolved));
  } catch {
    // Kept for this visit only.
  }
  listeners.forEach((l) => l());
}

function useResolved(): Resolved[] {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return resolvedSince(stored(), Date.now());
}

/** What a thread stopped on a prompt is about, for its queue row: the
 *  headline of what it said this turn, else what you asked it. */
function promptLine(said: string, asked: string): string {
  const head = said ? (readCard(said).headline ?? said.split("\n").find((l) => l.trim()) ?? "") : "";
  const text = (head || (asked.trim() === CATCH_UP ? "" : asked)).replace(/(\*\*|__|`)/g, "").replace(/\s+/g, " ").trim();
  return text || "A choice in its terminal";
}

export function InboxRail({
  rail,
  open,
  putOff,
  focus,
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
      return <RailRow key={k} k={k} waiting={w} project={projectOf(w)} answer={answerOf(w)} on={k === focus} isLater={isLater} onPick={() => onPick(k)} />;
    });
  // The card with the keys shows, even past the first few.
  const at = (ws: Waiting[]) => ws.findIndex((w) => keyOf(w) === focus);
  return (
    <nav className="inbox-rail" ref={rail} aria-label="Waiting threads">
      <ListMotion attr="key" />
      {open.length + putOff.length > 0 && (
        <div className="inbox-rail-actions">
          <button
            className="btn btn-sm"
            disabled={!recommendable}
            onClick={onPickRecommended}
            title="On every card you haven't started, pick what its reply recommends (⇧R). Nothing is sent until you send it"
          >
            Pick recommended{recommendable ? ` · ${recommendable}` : ""}
          </button>
          <button className="btn btn-sm btn-primary" disabled={!ready || sendingAll} onClick={onSendAll} title="Send every card's answer at once (⇧↵)">
            {sendingAll ? "Sending…" : ready > 1 ? `Send ${ready}` : "Send all"}
          </button>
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
        <Group id="decisions.resolved" title="Resolved" items={done} limit={LIMIT} folded className="inbox-group" hint="What you answered here in the last 24 hours">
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
  isLater,
  onPick,
}: {
  k: string;
  waiting: Waiting;
  project: string;
  answer: Answer;
  on: boolean;
  isLater: boolean;
  onPick: () => void;
}) {
  const { agent, card, prompt } = waiting;
  const q = firstQuestion(card);
  const said = prompt ? "" : pickedWords(card, dropStale(answer, staleIn(card, waiting.n, answer)));
  const asks = card?.asks.length ?? 0;
  const about = useMemo(() => (prompt ? promptLine(waiting.said, waiting.asked) : ""), [prompt, waiting.said, waiting.asked]);
  const line = prompt
    ? about
    : q
      ? q.text
      : waiting.earlier.length
        ? "Decisions left open earlier"
        : (card?.asksNote.split("\n").find((l) => l.trim()) ?? "Waits on your reply").replace(/(\*\*|__|`)/g, "");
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
        {prompt ? (
          <span className="inbox-row-tag is-prompt">terminal</span>
        ) : said ? null : asks > 1 ? (
          <span className="inbox-row-tag">{asks} decisions</span>
        ) : null}
      </span>
    </button>
  );
}

/** A decision you answered here: what it asked and what you said. A click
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
