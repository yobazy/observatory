// An app's errors jumped (S180): what, how many against its usual, where, and
// Start a fix, which fills in New task. On Home and at the top of Metrics,
// until it's put away.
import { alertLine, alertTitle, fixTask } from "../nebula/errorAlerts";
import { putAlertAway, useErrorAlerts } from "../nebula/errorAlertsLoad";
import { isObservatory } from "../nebula/lead";
import { useAppState } from "../nebula/store";
import { ListMotion } from "./ListMotion";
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
        <li key={a.id} data-key={a.id} className="error-alert">
          <span className="error-alert-text">
            <strong>{alertTitle(a)}</strong>
            <span>{alertLine(a)}</span>
          </span>
          {repo && (
            <button type="button" className="btn btn-sm" onClick={() => onFix(fixTask(a), repo)} title="Opens New task with what's known filled in">
              Start a fix
            </button>
          )}
          <button type="button" className="icon-btn" onClick={() => void putAlertAway(a.id)} aria-label="Put away" title="Put away, on every device. It isn't told again unless it stops for a week, or a later version has it far more.">
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
