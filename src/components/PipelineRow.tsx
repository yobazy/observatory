// One workflow on the Pipelines page (S145): its name, an On/Off switch
// (S147), its last runs as dots (oldest on the left), the latest run in
// words and Run now. Opened, it lists the runs, each a link to that run in
// n8n's editor, a failed one with the node it stopped at, its error and
// Retry.
import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { N8nExecution, N8nWorkflow } from "../nebula/n8nTypes";
import { editorUrl, failureLine, runLength, runLine, startWords, statusWord, toneOf, workflowUrl } from "../nebula/n8n";
import { openOutside } from "../nebula/links";
import { blockedNow, newerUnderWay, pendingRetry, pendingRun, shownOn, type PendingRun } from "../nebula/pendingRuns";
import { failureOf } from "../nebula/pipelineFailures";
import { asksFirst, forgetLate, retryRun, runAgreed, runNow, switchOn, usePipelineActions } from "../nebula/pipelineActions";

/** Clicks this close together are one double-click. */
const DOUBLE_MS = 500;

const stop = (f: () => void) => (e: MouseEvent) => {
  e.stopPropagation();
  f();
};

export function PipelineRow({
  base,
  w,
  open,
  onToggle,
  now,
  h24,
  refused,
}: {
  base: string;
  w: N8nWorkflow;
  open: boolean;
  onToggle: () => void;
  now: number;
  h24: boolean;
  /** Why n8n takes nothing from here now, when it refused the key. */
  refused: string | null;
}) {
  const acts = usePipelineActions();
  const [asked, setAsked] = useState(false);
  // The rest of a double-click, on what has just changed under the pointer.
  const runButton = useRef<HTMLButtonElement>(null);
  const turned = useRef(0);
  // One that's ignored counts as the last, however many come.
  const settled = () => {
    if (Date.now() - turned.current > DOUBLE_MS) return true;
    turned.current = Date.now();
    return false;
  };
  const ask = (on: boolean) => {
    turned.current = Date.now();
    setAsked(on);
  };
  const latest = w.executions[0];
  const dots = [...w.executions].reverse();
  const thrown = acts.throws[w.id];
  const on = shownOn(w, thrown, now);
  const running = acts.asking.includes(`run:${w.id}`) || !!pendingRun(acts.pending, w.id);
  const blocked = blockedNow(acts.blocked[w.id], w);
  // In its own row, where no click can go through it to another workflow.
  const cant = running || !!blocked || !!refused;
  const asking = asked && !cant;
  // It doesn't come back by itself once it can again.
  if (asked && cant) setAsked(false);
  // Esc takes back the question, not the page under it.
  const onKey = (e: KeyboardEvent) => {
    if (!asking || e.key !== "Escape") return;
    e.nativeEvent.stopPropagation();
    ask(false);
    runButton.current?.focus();
  };
  const run = () => {
    // A click doesn't focus a button in the Mac's WebKit.
    runButton.current?.focus();
    if (!settled()) return;
    if (asking) ask(false);
    else if (asksFirst(w.id)) ask(true);
    else void runNow(w.id);
  };
  // Why it's failing, said without opening it.
  const failing = failureOf(w);
  const failedRun = failing && w.executions.find((e) => e.id === failing.latestId);
  const line = failedRun ? failureLine(failedRun) : null;
  // A newer run is under way: whose failure this is, said.
  const failure = line && failedRun !== latest ? `Last finished run ${line[0].toLowerCase()}${line.slice(1)}` : line;
  const late = acts.late.filter((p) => p.workflowId === w.id);
  return (
    <li className={`pipe-row${open ? " is-open" : ""}`}>
      <div className={`pipe-head${asking ? " is-asking" : ""}`} onClick={() => settled() && onToggle()} onKeyDown={onKey}>
        <button className="pipe-toggle" onClick={stop(onToggle)} aria-expanded={open} title={open ? "Hide its runs" : "Show its runs"}>
          <span className="act-chev" aria-hidden>
            {open ? "▾" : "▸"}
          </span>
          <span className="pipe-name" title={w.name}>{w.name}</span>
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${w.name} on`}
          className={`switch pipe-switch${on ? " is-on" : ""}`}
          disabled={thrown?.doneAt === null || !!refused}
          onClick={stop(() => void switchOn(w.id, !on))}
          title={refused ?? (on ? "On: its trigger runs it. Click to turn it off." : "Off: only a run by hand starts it. Click to turn it on.")}
        >
          <span className="switch-knob" aria-hidden />
        </button>
        <span className="pipe-dots" role={dots.length ? "img" : undefined} aria-label={!dots.length ? undefined : `${dots.length === 1 ? "Last run" : `Last ${dots.length} runs, oldest first`}: ${dots.map((e) => statusWord(e.status)).join(", ")}`}>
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
        {asking && (
          <RunAsk
            name={w.name}
            on={on}
            onYes={() => {
              ask(false);
              void runAgreed(w.id);
            }}
          />
        )}
        <button
          className="btn btn-sm pipe-run-now"
          ref={runButton}
          onClick={stop(run)}
          disabled={cant}
          aria-busy={running}
          aria-label={asking ? `Cancel running ${w.name}` : undefined}
          title={refused ?? blocked ?? (asking ? "Don't run it" : "Run it now, as its trigger would")}
        >
          {running ? "Running…" : asking ? "Cancel" : "Run now"}
        </button>
      </div>
      {!open && failure && failedRun && (
        <div className="pipe-failure">
          <p className="pipe-note is-bad" title={failure}>
            {failure}
          </p>
          <RetryButton w={w} e={failedRun} pending={acts.pending} asking={acts.asking} refused={refused} />
        </div>
      )}
      {blocked && <p className="pipe-note">{blocked}</p>}
      {late.map((p) => (
        <LateNote key={`${p.kind}:${p.of ?? p.at}`} p={p} base={base} />
      ))}
      {open && (
        <ul className="pipe-runs" aria-label={`${w.name}'s runs`}>
          {w.executions.length === 0 && <li className="pipe-none">No runs yet. A run shows here once its trigger fires.</li>}
          {w.executions.map((e) => (
            <RunItem key={e.id} base={base} w={w} e={e} now={now} h24={h24} pending={acts.pending} asking={acts.asking} refused={refused} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Before a workflow's first Run now, over its last run. Its Cancel is Run
 *  now's own button, which keeps the keys, so ↵ again runs nothing. */
function RunAsk({ name, on, onYes }: { name: string; on: boolean; onYes: () => void }) {
  return (
    <span className="pipe-ask" onClick={(e) => e.stopPropagation()}>
      <span className="pipe-ask-text" role="alert" title="Anything it sends or changes goes out">
        {on ? "This is a real run." : "It's off: one real run."} <span className="pipe-ask-more">Only n8n can stop it.</span>
      </span>
      <button type="button" className="btn btn-sm btn-primary" aria-label={`Run ${name}`} onClick={onYes}>
        Run it
      </button>
    </span>
  );
}

function RunItem({
  base,
  w,
  e,
  now,
  h24,
  pending,
  asking,
  refused,
}: {
  base: string;
  w: N8nWorkflow;
  e: N8nExecution;
  now: number;
  h24: boolean;
  pending: PendingRun[];
  asking: string[];
  refused: string | null;
}) {
  const failed = failureLine(e);
  return (
    <li className="pipe-run-item">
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
      {failed && <RetryButton w={w} e={e} pending={pending} asking={asking} refused={refused} />}
    </li>
  );
}

/** Retry a failed run: on it in the opened list, and beside why the workflow is failing. */
function RetryButton({ w, e, pending, asking, refused }: { w: N8nWorkflow; e: N8nExecution; pending: PendingRun[]; asking: string[]; refused: string | null }) {
  const retrying = asking.includes(`retry:${e.id}`) || !!pendingRetry(pending, e.id);
  // A newer run may put it right by itself.
  const newer = !retrying && newerUnderWay(w, e, pending, asking);
  return (
    <button
      className="btn btn-sm pipe-retry-btn"
      onClick={() => void retryRun(w.id, e.id)}
      disabled={retrying || newer || !!refused}
      aria-busy={retrying}
      aria-label={`Retry ${w.name}`}
      title={refused ?? (newer ? "A newer run is under way" : "Run it again with the workflow as it is now in n8n")}
    >
      {retrying ? "Retrying…" : "Retry"}
    </button>
  );
}

/** A run started here that hadn't finished a minute on. */
export function LateNote({ p, base }: { p: PendingRun; base: string }) {
  const url = p.executionId ? editorUrl(base, p.workflowId, p.executionId) : workflowUrl(base, p.workflowId);
  return (
    <p className="pipe-note is-late">
      Started, still running:{" "}
      <button
        className="pipe-link"
        onClick={() => {
          openOutside(url);
          forgetLate(p);
        }}
      >
        see it in n8n ↗
      </button>
    </p>
  );
}
