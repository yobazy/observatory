// A failed pipeline run that needs you (S146), where threads that need you
// show: the Inbox, above its threads, and the Threads page's Needs you tab.
// One row per n8n workflow, its failures folded ("failed ×3") with the
// latest's node and error. It opens that run in n8n's editor; Retry, on
// hover (S147), runs it again, and Dismiss hides it until the workflow
// fails again.
import { useEffect, useRef } from "react";
import { editorUrl } from "../nebula/n8n";
import { relativeTime } from "../nebula/age";
import { openOutside } from "../nebula/links";
import { failureWords, type PipelineFailure } from "../nebula/pipelineFailures";
import { clearFocused, dismissFailure, useFocusedFailure } from "../nebula/pipelineFailuresLoad";
import { retrying } from "../nebula/pendingRuns";
import { retryRun, usePipelineActions } from "../nebula/pipelineActions";
import { PipelinesGlyph } from "./Pipelines";
import { ToneMark } from "./Marks";
import "./pipelines.css";

export function PipelineFailureRow({ f, base, now }: { f: PipelineFailure; base: string; now: number }) {
  const focused = useFocusedFailure() === f.workflowId;
  const row = useRef<HTMLButtonElement>(null);
  // Opened on from its notification: brought into view and lit a moment.
  useEffect(() => {
    if (!focused) return;
    row.current?.scrollIntoView({ block: "nearest" });
    row.current?.focus({ preventScroll: true });
    const t = setTimeout(clearFocused, 4000);
    return () => clearTimeout(t);
  }, [focused]);
  const words = failureWords(f);
  const acts = usePipelineActions();
  const busy = acts.asking.includes(`retry:${f.latestId}`) || retrying(acts.pending, f.workflowId);
  return (
    <li className="feed-item is-pipeline has-edge is-failed">
      <button
        ref={row}
        className={`feed-row${focused ? " is-selected" : ""}`}
        data-workflow={f.workflowId}
        onClick={() => openOutside(editorUrl(base, f.workflowId, f.latestId))}
        title="Open this run in n8n's editor"
      >
        <span className="pipe-fail-glyph">
          <PipelinesGlyph />
        </span>
        <span className="feed-main">
          <span className="feed-top">
            <span className="feed-name">{f.name}</span>
            {busy ? <span className="feed-kind is-retrying">Retrying…</span> : <span className="feed-kind is-failed">Pipeline</span>}
            <span className="feed-age" title={f.at ? new Date(f.at).toLocaleString() : undefined}>
              {f.at ? relativeTime(f.at, now) : ""}
            </span>
          </span>
          <span className="feed-sub">
            <span className="feed-text is-bad" title={f.error}>
              <ToneMark tone="bad" />
              {words}
            </span>
          </span>
        </span>
        <span className="sr-only">, pipeline {words}</span>
      </button>
      <span className="feed-actions">
        <button
          className="feed-act"
          onClick={() => void retryRun(f.workflowId, f.latestId)}
          disabled={busy}
          aria-busy={busy}
          aria-label={`Retry ${f.name}'s failed run`}
          title="Run it again with the workflow as it is now in n8n"
        >
          {busy ? "Retrying…" : "Retry"}
        </button>
        <button
          className="feed-act"
          onClick={() => dismissFailure(f.workflowId, f.latestId)}
          aria-label={`Dismiss ${f.name}'s failure`}
          title="Take it out until it fails again"
        >
          Dismiss
        </button>
      </span>
    </li>
  );
}

/** The failing pipelines under their heading, above the threads. */
export function PipelineFailures({ rows, base, now }: { rows: PipelineFailure[]; base: string; now: number }) {
  if (!rows.length) return null;
  return (
    <section className="feed-group is-pipelines" aria-label="Pipelines">
      <h3 className="feed-day">
        Pipelines
        <span className="feed-day-count">{rows.length}</span>
      </h3>
      <ul className="feed-list">
        {rows.map((f) => (
          <PipelineFailureRow key={f.workflowId} f={f} base={base} now={now} />
        ))}
      </ul>
    </section>
  );
}
