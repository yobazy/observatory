// Beside the card on Decide: what you put off, with when it's back, and what
// you sent, with how it's getting on. In a narrow window each folds to its
// count. Opening either leaves the card and its draft alone.
import { useEffect, useState, type ReactNode } from "react";
import { relativeTime } from "../../nebula/status";
import { getState, useAppState, type State } from "../../nebula/store";
import { putOffs, useDesk } from "../../nebula/home/desk";
import { backWhen } from "../../nebula/home/later";
import type { Row } from "../../nebula/home/queue";
import { checkAgain, outgoing } from "../../nebula/home/send";
import { plain } from "../../nebula/home/words";
import { firstQuestion } from "../../nebula/inboxAnswers";
import { openThread } from "../../nebula/miniBoardBridge";
import type { Resolved } from "../../nebula/resolvedDecisions";
import { useResolved } from "../../nebula/resolvedStore";
import type { Queue } from "./useQueue";

const NARROW = "(max-width: 1040px)";
const SHOWN = 6;
const DAY = 86_400_000;

function useNarrow(): boolean {
  const [narrow, set] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const q = window.matchMedia(NARROW);
    const on = () => set(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return narrow;
}

export function DecideRail({ queue, onReview, nameOf }: { queue: Queue; onReview: (r: Row) => void; nameOf: (r: Row) => string }) {
  const off = putOffs.use();
  const out = outgoing.use();
  const sent = useResolved();
  const narrow = useNarrow();
  const card = useDesk().current?.w;
  // Typed and never seen to arrive: listed for a day, or it would go unsaid
  // once its card has gone. The card on screen says so itself.
  const unsure = Object.values(out).filter((h) => h.phase === "unknown" && Date.now() - h.at < DAY && !(card?.agent.id === h.agent && card.n === h.shown.n));
  return (
    <aside className={`hub-rail${narrow ? " is-narrow" : ""}`} aria-label="Put off and sent">
      <Fold title="Later" count={queue.later.length} narrow={narrow} empty="Nothing put off">
        {queue.later.map((r) => (
          <li key={r.w.agent.id} className="hub-row">
            <span className="hub-row-where">{nameOf(r)}</span>
            <span className="hub-row-q">{r.w.prompt ? "Waiting in its terminal" : plain(firstQuestion(r.w.card)?.text ?? "Waits on your reply")}</span>
            <span className="hub-row-foot">
              <span>Back {backWhen(off[r.w.agent.id]?.until ?? "", new Date(queue.now))}</span>
              <button className="link-btn" onClick={() => onReview(r)} aria-label={`Review now: ${nameOf(r)}`}>
                Review now
              </button>
            </span>
          </li>
        ))}
      </Fold>
      {unsure.length > 0 && (
        <Fold title="Not confirmed" count={unsure.length} narrow={narrow} empty="">
          {unsure.map((h) => (
            <SentRow key={h.id} r={{ id: h.agent, name: h.name, question: h.question, said: h.said, at: h.typedAt ?? h.at }} unsure />
          ))}
        </Fold>
      )}
      <Fold title="Sent" count={sent.length} narrow={narrow} empty="Nothing sent today">
        {sent.slice(0, SHOWN).map((r) => (
          <SentRow key={`${r.id}@${r.at}`} r={r} />
        ))}
        {sent.length > SHOWN && <li className="hub-row-more">{sent.length - SHOWN} more in Decisions, under Resolved</li>}
      </Fold>
    </aside>
  );
}

function Fold({ title, count, narrow, empty, children }: { title: string; count: number; narrow: boolean; empty: string; children: ReactNode }) {
  const [open, setOpen] = useState(!narrow);
  useEffect(() => setOpen(!narrow), [narrow]);
  return (
    <section>
      <h3>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          {title} ({count})
        </button>
      </h3>
      {open && (count ? <ul>{children}</ul> : <p className="hub-row-more">{empty}</p>)}
    </section>
  );
}

/** "Working" only once its thread says so, after the answer went. */
function standing(s: State, r: Resolved): { word: string; tone: string } {
  const a = s.agents[r.id];
  // Its status can move a moment before the answer is noted as arrived.
  return a?.status === "running" && a.status_changed_at > r.at - 15_000 ? { word: "Working", tone: "run" } : { word: "Sent", tone: "done" };
}

function SentRow({ r, unsure = false }: { r: Resolved; unsure?: boolean }) {
  const state = useAppState();
  const [open, setOpen] = useState(false);
  const agent = state.agents[r.id];
  const project = agent && state.projects[state.worktrees[agent.worktree_id]?.project_id ?? ""]?.name;
  const { word, tone } = unsure ? { word: "Not confirmed", tone: "bad" } : standing(state, r);
  return (
    <li className={`hub-row${open ? " is-open" : ""}`}>
      <button className="hub-row-main" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="hub-row-where">{[project, agent?.name ?? r.name].filter(Boolean).join(" / ")}</span>
        <span className="hub-row-q">{r.question}</span>
        {r.said && <span className="hub-row-said">{r.said}</span>}
        <span className="hub-row-foot">
          <span className={`hub-tone is-${tone}`}>{word}</span>
          <span title={new Date(r.at).toLocaleString()}>{relativeTime(r.at) === "now" ? "just now" : `${relativeTime(r.at)} ago`}</span>
        </span>
      </button>
      {open && (
        <span className="hub-row-foot">
          {unsure && (
            <button className="link-btn" onClick={() => void checkAgain(r.id)}>
              Check again
            </button>
          )}
          {agent ? (
            <button className="link-btn" onClick={() => getState().agents[r.id] && openThread(r.id)}>
              View thread
            </button>
          ) : (
            <span>Its thread is gone</span>
          )}
        </span>
      )}
    </li>
  );
}
