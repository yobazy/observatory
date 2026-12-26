import { useMemo } from "react";
import { retryTask, useBatches, type Batch, type BatchTask } from "../nebula/batch";
import { kickBatches, putBackOnBoard, takeOffBoard } from "../nebula/batchRunner";
import { batchSummary, dispatchedLine, taskTitle } from "../nebula/board";
import { useWaits } from "../nebula/launchRoom";
import { flash, useAppState } from "../nebula/store";
import "./dispatched.css";

/** How many tasks that couldn't start are listed; the board has the rest. */
const SHOWN = 3;

const isStuck = (t: BatchTask) => !t.done && !t.cancelled && (t.state === "blocked" || t.state === "failed") && !!t.note;

/** What's been dispatched, in a line, and the latest tasks that couldn't
 *  start, each with why; the board (DispatchBoard.tsx) tracks every task. */
export function DispatchedSummary({ onBoard }: { onBoard: () => void }) {
  const batches = useBatches();
  const { agents, queue, projects } = useAppState();
  const waits = useWaits();
  const live = useMemo(() => batches.filter((b) => !b.dismissed), [batches]);
  const tasks = useMemo(() => live.flatMap((b) => b.tasks), [live]);
  if (!tasks.length) return null;
  // The board's counts, so a session stopped at its plan says it needs you.
  const line = dispatchedLine(batchSummary(tasks, agents, (id) => queue[id]?.length ?? 0), waits);
  const stuck = live.flatMap((b) => b.tasks.filter(isStuck).map((t) => ({ b, t }))).reverse();
  const more = stuck.length - SHOWN;
  return (
    <section className="dispatched" aria-label="Dispatched">
      <div className="dispatched-line">
        <span role="status">{line}</span>
        <button type="button" className="link-btn" onClick={onBoard}>
          Open the board
        </button>
      </div>
      {stuck.length > 0 && (
        <ul className="dispatched-stuck" aria-label="Couldn't start">
          {stuck.slice(0, SHOWN).map(({ b, t }) => (
            <Stuck key={t.id} batch={b} task={t} project={t.projectId ? projects[t.projectId]?.name : undefined} />
          ))}
        </ul>
      )}
      {more > 0 && (
        <button type="button" className="link-btn link-quiet dispatched-more" onClick={onBoard}>
          {more} more on the board
        </button>
      )}
    </section>
  );
}

function Stuck({ batch, task: t, project }: { batch: Batch; task: BatchTask; project?: string }) {
  const title = taskTitle(t.text);
  const unsure = /cut short/i.test(t.note ?? "");
  // Off the board a batch goes whole, so only when nothing else is in it.
  const alone = batch.tasks.every(isStuck);
  const dismiss = () => {
    takeOffBoard([batch.id]);
    flash(`Dismissed “${taskTitle(t.text, undefined, 48)}”`, 6000, { label: "Undo", run: () => putBackOnBoard([batch.id]) });
  };
  return (
    <li>
      <div className="dispatched-what">
        <span className="dispatched-title" title={t.text}>
          {title}
        </span>
        <span className="dispatched-why" title={t.note}>
          {project && (
            <>
              <b>{project}</b> ·{" "}
            </>
          )}
          {t.note}
        </span>
      </div>
      {t.state === "failed" && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            if (retryTask(batch.id, t.id)) kickBatches();
          }}
          title={unsure ? "It may have started after all: check the project for its session first" : "Launch it again"}
          aria-label={`Retry ${title}`}
        >
          Retry
        </button>
      )}
      {alone && (
        <button type="button" className="icon-btn" onClick={dismiss} title="Take it off the board" aria-label={`Dismiss ${title}`}>
          ×
        </button>
      )}
    </li>
  );
}
