// One workflow on the Pipelines page (S145): its name, On or Off, its last
// runs as dots (oldest on the left) and the latest run in words. Opened, it
// lists the runs, each a link to that run in n8n's editor, a failed one
// with the node it stopped at and its error.
import type { N8nWorkflow } from "../nebula/n8nTypes";
import { editorUrl, failureLine, runLength, runLine, startWords, statusWord, toneOf } from "../nebula/n8n";
import { openOutside } from "../nebula/links";

export function PipelineRow({
  base,
  w,
  open,
  onToggle,
  now,
  h24,
}: {
  base: string;
  w: N8nWorkflow;
  open: boolean;
  onToggle: () => void;
  now: number;
  h24: boolean;
}) {
  const latest = w.executions[0];
  const dots = [...w.executions].reverse();
  return (
    <li className={`pipe-row${open ? " is-open" : ""}`}>
      <button className="pipe-head" onClick={onToggle} aria-expanded={open} title={open ? "Hide its runs" : "Show its runs"}>
        <span className="act-chev" aria-hidden>
          {open ? "▾" : "▸"}
        </span>
        <span className="pipe-name">{w.name}</span>
        <span
          className={`pipe-pill${w.on ? " is-on" : ""}`}
          title={w.on ? "On: its trigger runs it" : "Off: only a manual run starts it"}
        >
          {w.on ? "On" : "Off"}
        </span>
        <span className="pipe-dots" aria-label={`Last ${dots.length} runs: ${dots.map((e) => statusWord(e.status)).join(", ")}`}>
          {dots.map((e) => (
            <span key={e.id} className={`pipe-dot is-${toneOf(e.status)}`} title={runLine(e, now, h24)} />
          ))}
        </span>
        <span className={`pipe-latest is-${latest ? toneOf(latest.status) : "idle"}`}>
          {latest ? (
            <>
              <span className="pipe-status">{statusWord(latest.status)}</span>
              <span className="pipe-when">{[startWords(latest.startedAt, now, h24), runLength(latest, now)].filter(Boolean).join(" · ")}</span>
            </>
          ) : (
            <span className="pipe-when">No runs yet</span>
          )}
        </span>
      </button>
      {open && (
        <ul className="pipe-runs" aria-label={`${w.name}'s runs`}>
          {w.executions.length === 0 && <li className="pipe-none">No runs yet. A run shows here once its trigger fires.</li>}
          {w.executions.map((e) => {
            const failed = failureLine(e);
            return (
              <li key={e.id}>
                <button className="pipe-run" onClick={() => openOutside(editorUrl(base, w.id, e.id))} title="Open this run in n8n's editor">
                  <span className={`pipe-dot is-${toneOf(e.status)}`} aria-hidden />
                  <span className="pipe-run-text">
                    <span className="pipe-run-line">
                      {runLine(e, now, h24)}
                      {e.retryOf && <span className="pipe-retry"> · retry of #{e.retryOf}</span>}
                    </span>
                    {failed && <span className="pipe-failed">{failed}</span>}
                  </span>
                  <span className="pipe-open" aria-hidden>
                    ↗
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
