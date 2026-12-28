import { useState } from "react";
import { useBatches, type BatchTask } from "../nebula/batch";
import { reschedule } from "../nebula/batchSchedule";
import { kickBatches } from "../nebula/batchRunner";
import { revise } from "../nebula/chatPlan";
import { useWaits } from "../nebula/launchRoom";
import { flash, useAppState } from "../nebula/store";

function ChangeStart({ batch, task }: { batch: string; task: BatchTask }) {
  const [words, type] = useState("");
  const s = useAppState();
  const parse = () => revise([{...task, needsChoice: false}], words, Date.now(), id => !!s.machineOf[id]);
  const preview = words.trim() && parse();
  function apply() {
    const result = parse();
    if ("error" in result) return;
    if (reschedule(batch, task.id, result.tasks[0].policy)) {
      flash("Schedule updated · " + result.summary);
      type("");
      kickBatches();
    } else flash("Task already started or left the queue.");
  }
  return <>
    <div className="ct-row">
      <input value={words} aria-label="Change queued task" placeholder="In 2 hours, use Codex…" onChange={e => type(e.target.value)} />
      <button type="button" className="btn btn-sm" disabled={!preview || "error" in preview} onClick={apply}>Apply</button>
    </div>
    {preview && <p role="status">{"error" in preview ? preview.error : "New schedule · " + preview.summary}</p>}
  </>;
}

export function ChatQueue() {
  const batches = useBatches();
  const waits = useWaits();
  const [selected, pick] = useState("");
  const pending = batches.flatMap(b => b.dismissed ? [] : b.tasks.flatMap(t =>
    t.state === "pending" && !t.origin && !t.launch && !t.kind && !t.report ? [{ batch: b.id, task: t }] : []));
  const row = pending.find(x => x.task.id === selected);
  if (!pending.length) return null;
  return <details className="ct-queue">
    <summary>Adjust queued work · {pending.length}</summary>
    <select aria-label="Queued work" value={row ? selected : ""} onChange={e => pick(e.target.value)}>
      <option value="">Choose a task…</option>
      {pending.map(({task}) => <option key={task.id} value={task.id}>{task.text.slice(0, 100)}</option>)}
    </select>
    {row && <>
      <p>{waits.get(row.task.id)?.why ?? "Waiting for a slot"}</p>
      <ChangeStart key={selected} {...row} />
    </>}
  </details>;
}
