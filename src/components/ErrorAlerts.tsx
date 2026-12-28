// An app's errors jumped (S180): what, how many against its usual, where, and
// Start a fix, which fills in New task. Once a thread is on it, that thread
// and where it stands instead. On Home and at the top of Metrics, until it's
// put away.
import { alertLine, alertTitle, fixOver, fixTask, type ErrorAlert } from "../nebula/errorAlerts";
import { putAlertAway, useErrorAlerts, useFix } from "../nebula/errorAlertsLoad";
import { itemOf, useItemFacts } from "../nebula/itemsNow";
import { isObservatory } from "../nebula/lead";
import { openThread } from "../nebula/miniBoardBridge";
import { useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { ListMotion } from "./ListMotion";
import { ItemLine } from "./StageLine";
import { StateWord } from "./StateWord";
import "./erroralerts.css";

export function ErrorAlerts({ onFix }: { onFix: (text: string, repo: string) => void }) {
  const alerts = useErrorAlerts();
  const { projects } = useAppState();
  // Without Observatory's own project there's nowhere to fix it.
  const repo = Object.values(projects).find(isObservatory)?.repo_path;
  return (
    <ul className={`error-alerts${alerts.length ? "" : " is-empty"}`} aria-label="Errors that jumped" aria-live="polite">
      <ListMotion attr="key" highlight={false} />
      {alerts.map((a) => (
        <AlertRow key={a.id} alert={a} onStart={repo ? () => onFix(fixTask(a), repo) : undefined} />
      ))}
    </ul>
  );
}

function AlertRow({ alert: a, onStart }: { alert: ErrorAlert; onStart?: () => void }) {
  const fix = useFix(a, useAppState().agents);
  return (
    <li data-key={a.id} className="error-alert">
      <span className="error-alert-text">
        <strong>{alertTitle(a)}</strong>
        <span>{alertLine(a)}</span>
        {fix && <FixLine fix={fix} />}
      </span>
      {onStart && (!fix || fixOver(fix)) && (
        <button type="button" className="btn btn-sm" onClick={onStart} title="Opens New task with what's known filled in">
          {fix ? "Start another" : "Start a fix"}
        </button>
      )}
      {fix && (
        <button type="button" className="btn btn-sm" onClick={() => openThread(fix.id)} title={`Opens ${fix.name}`}>
          Open fix
        </button>
      )}
      <button type="button" className="icon-btn" onClick={() => void putAlertAway(a.id)} aria-label="Put away" title="Put away, on every device. It isn't told again unless it stops for a week, or a later version has it far more.">
        ×
      </button>
    </li>
  );
}

/** The thread on it and where that stands, as its row in a list says it. */
function FixLine({ fix }: { fix: Agent }) {
  const state = useAppState();
  useItemFacts();
  return (
    <span className="error-alert-fix">
      <span className="error-alert-name">{fix.name}</span>
      <span aria-hidden>·</span>
      <ItemLine item={itemOf(state, fix)} plain={<StateWord agent={fix} />} />
    </span>
  );
}
