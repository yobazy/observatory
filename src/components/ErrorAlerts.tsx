// An app's errors jumped (S180): what, how many against its usual, where, and
// Start a fix, which fills in New task. Once a thread is on it, the card says
// so, with that thread and where it stands. On Home until it's fixed or put
// away, and at the top of Metrics until it's put away.
import { relativeTime } from "../nebula/age";
import { alertLine, alertTitle, fixStand, fixTask, startsFix, type ErrorAlert, type FixStand } from "../nebula/errorAlerts";
import { putAlertAway, useErrorAlerts, useFixes } from "../nebula/errorAlertsLoad";
import { itemOf, stageIn, useItemFacts } from "../nebula/itemsNow";
import { isObservatory } from "../nebula/lead";
import { openThread } from "../nebula/miniBoardBridge";
import { useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { ListMotion } from "./ListMotion";
import { ItemLine } from "./StageLine";
import { StateWord } from "./StateWord";
import "./erroralerts.css";

/** `fixed`: show the ones whose fix is finished too. */
export function ErrorAlerts({ onFix, fixed = false }: { onFix: (text: string, repo: string) => void; fixed?: boolean }) {
  const alerts = useErrorAlerts();
  const state = useAppState();
  const fixes = useFixes(alerts, state.agents);
  useItemFacts();
  // Without Observatory's own project there's nowhere to fix it.
  const repo = Object.values(state.projects).find(isObservatory)?.repo_path;
  const rows = alerts
    .map((alert) => {
      const fix = fixes[alert.id] ?? null;
      const item = fix && itemOf(state, fix);
      const stage = item && stageIn(state, item)?.stage;
      const pr = item && state.prs[item.group.worktree];
      const merged = stage === "merged" || stage === "cleared" ? { at: pr?.kind === "found" ? pr.pr.mergedAt : undefined } : null;
      return { alert, fix, stand: fixStand(alert, fix, merged) };
    })
    .filter((r) => fixed || r.stand !== "done");
  return (
    <ul className={`error-alerts${rows.length ? "" : " is-empty"}`} aria-label="Errors that jumped" aria-live="polite">
      <ListMotion attr="key" highlight={false} />
      {rows.map((r) => (
        <AlertRow key={r.alert.id} {...r} onStart={repo ? () => onFix(fixTask(r.alert), repo) : undefined} />
      ))}
    </ul>
  );
}

function AlertRow({ alert: a, fix, stand, onStart }: { alert: ErrorAlert; fix: Agent | null; stand: FixStand; onStart?: () => void }) {
  const start = startsFix(stand);
  return (
    <li data-key={a.id} className="error-alert">
      <span className="error-alert-text">
        <strong>{alertTitle(a, stand)}</strong>
        <span>
          {alertLine(a)}
          {stand === "again" && a.last && ` It last happened ${ago(a.last)}.`}
        </span>
        {fix && <FixLine fix={fix} />}
      </span>
      {fix && (
        <button type="button" className="btn btn-sm" onClick={() => openThread(fix.id)} title={`Opens ${fix.name}`}>
          Open fix
        </button>
      )}
      {onStart && start && (
        <button type="button" className="btn btn-sm" onClick={onStart} title="Opens New task with what's known filled in">
          {start}
        </button>
      )}
      <button type="button" className="icon-btn" onClick={() => void putAlertAway(a.id)} aria-label="Put away" title="Put away, on every device. It isn't told again unless it stops for a week, or a later version has it far more.">
        ×
      </button>
    </li>
  );
}

const ago = (ms: number) => {
  const t = relativeTime(ms);
  return t === "now" ? "just now" : `${t} ago`;
};

/** The thread on it and where that stands, as its row in a list says it. */
function FixLine({ fix }: { fix: Agent }) {
  const state = useAppState();
  return (
    <span className="error-alert-fix">
      <span className="error-alert-name">{fix.name}</span>
      <span aria-hidden>·</span>
      <ItemLine item={itemOf(state, fix)} plain={<StateWord agent={fix} />} />
    </span>
  );
}
