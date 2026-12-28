import { useState } from "react";
import { revise } from "../nebula/chatPlan";
import type { PlanTask } from "../nebula/router";
import { useAppState } from "../nebula/store";
import "./planEdit.css";

export function PlanEdit({ tasks, words, type, change }: {
  tasks: PlanTask[]; words: string; type: (s: string) => void; change: (rows: PlanTask[]) => void;
}) {
  const s = useAppState();
  const [last, save] = useState<{ before: PlanTask[]; after: PlanTask[]; summary: string }>();
  const parse = () => revise(tasks, words, Date.now(), id => !!s.machineOf[id]);
  const preview = words.trim() ? parse() : null;
  function apply() {
    const result = parse();
    if ("error" in result) return;
    save({ before: tasks, after: result.tasks, summary: result.summary });
    change(result.tasks);
    type("");
  }
  return <div className="plan-edit">
    <div className="ct-row">
      <input aria-label="Adjust schedule" placeholder="Adjust timing, order or agent…" value={words}
        onChange={e => type(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); apply(); }
        }} />
      {words && <button type="button" className="link-btn" onClick={() => type("")}>Clear</button>}
      <button type="button" className="btn btn-sm" disabled={!preview || "error" in preview} onClick={apply}>Apply</button>
    </div>
    {preview ? <p role="status">{"error" in preview ? preview.error : "Preview · " + preview.summary}</p>
      : last?.after === tasks ? <p role="status">Applied · {last.summary} <button type="button" className="link-btn" onClick={() => change(last.before)}>Undo</button></p>
      : <div className="plan-examples">{["Tomorrow at 9", "Keep 20% free", "Use learned models", ...(tasks.length > 1 ? ["Run in order", "Task 2 after 1 merges"] : [])].map(example =>
        <button key={example} type="button" onClick={() => type(example)}>{example}</button>)}</div>}
  </div>;
}
