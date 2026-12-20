// Settings › Privacy: conversation search's index (ConvoIndex.tsx), workflow metrics (S79), which go to pc for the Metrics
// view and its report, and the usage log (uselog.ts), which stays on this Mac.
import { savePrefs } from "../nebula/theme";
import { flash, setState, useAppState } from "../nebula/store";
import { clearUseLog, useLogPath } from "../nebula/uselog";
import { momentsDir } from "../nebula/moments";
import { openInApp } from "../nebula/openInApp";
import { parsePeers } from "../nebula/machines";
import { metricsHub, metricsOn } from "../nebula/metricsDesktop";
import { IS_WEB } from "../web/platform";
import { ConvoIndexSettings } from "./ConvoIndex";
import { Group, More, Setting, Switch } from "./SettingsKit";

export function PrivacySettings() {
  return (
    <>
      <ConvoIndexSettings />
      <WorkflowMetrics />
      <UsageLog />
    </>
  );
}

/** Workflow metrics: on or off, and the machine they go to. */
function WorkflowMetrics() {
  const { prefs } = useAppState();
  const peers = parsePeers(prefs.machines);
  const hub = metricsHub(prefs);
  return (
    <Group title="Workflow metrics">
      <Setting id="metrics">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-metrics">
            Note how I use Observatory
          </label>
          <span className="setting-hint">For the Metrics view. Never what you type or read, file or project names; sent only to your own machine.</span>
          <details className="setting-more">
            <summary>What it notes</summary>
            <p>
              The views you open and how long you stay, what you start, answer and try again, where you fall back to the
              terminal, and errors by kind, from this app, the web app and the phone, for the Metrics view and{" "}
              <code>observatory metrics</code> on pc. Off stops it at once.
            </p>
          </details>
        </div>
        <Switch id="set-metrics" on={metricsOn(prefs)} onChange={(on) => void savePrefs({ ...prefs, keepMetrics: on })} />
      </Setting>
      <Setting id="metrics-to">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-metrics-to">
            Kept on
          </label>
          <span className="setting-hint">
            {IS_WEB
              ? "The machine this page comes from."
              : hub
                ? `This machine, and sent to ${hub.name}, which counts them with the phone's.`
                : peers.length
                  ? "This machine only."
                  : "This machine only. Add pc under Machines to send them there."}
          </span>
        </div>
        {!IS_WEB && peers.length > 0 && (
          <select
            id="set-metrics-to"
            className="setting-input"
            value={hub?.name ?? ""}
            onChange={(e) => void savePrefs({ ...prefs, metricsTo: e.target.value })}
          >
            {peers.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
            <option value="">This machine only</option>
          </select>
        )}
      </Setting>
      <Setting id="metrics-view">
        <div className="setting-text">
          <span className="setting-label">Metrics</span>
          <span className="setting-hint">Top workflows, funnels, time to answer, terminal fallbacks and errors, for 7 or 30 days.</span>
        </div>
        <button className="btn" onClick={() => setState({ view: "metrics" })}>
          Open Metrics
        </button>
      </Setting>
    </Group>
  );
}

/** The usage log (uselog.ts): on or off, and the file it keeps. */
function UsageLog() {
  const { prefs } = useAppState();
  const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const reveal = async () => {
    try {
      const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
      await revealItemInDir(await useLogPath());
    } catch (e) {
      flash(`Couldn't show the log: ${errText(e)}`);
    }
  };
  const showMoments = async () => {
    try {
      await openInApp(await momentsDir());
    } catch (e) {
      flash(`Couldn't show moments: ${errText(e)}`);
    }
  };
  const clear = () =>
    void clearUseLog()
      .then(() => flash("Usage log deleted"))
      .catch((e) => flash(`Couldn't delete the log: ${errText(e)}`));
  return (
    <Group title="Usage log">
      <Setting id="use-log">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-use-log">
            Keep a usage log
          </label>
          <span className="setting-hint">
            What you click and open, shortcuts and errors, in a file on this Mac. Never what you type, and nothing is sent.
          </span>
        </div>
        <Switch id="set-use-log" on={prefs.keepUseLog === true} onChange={(on) => void savePrefs({ ...prefs, keepUseLog: on })} />
      </Setting>
      <Setting id="use-log-file">
        <div className="setting-text">
          <span className="setting-label">The log</span>
          <span className="setting-hint">One JSON line per event, in usage-log.jsonl.</span>
        </div>
        <div className="setting-inline">
          <button className="btn" onClick={() => void reveal()}>
            Show in Finder
          </button>
          <button className="btn" onClick={clear}>
            Delete
          </button>
        </div>
      </Setting>
      <Setting id="moments">
        <div className="setting-text">
          <span className="setting-label">Marked moments</span>
          <span className="setting-hint">
            <kbd>⇧⌘M</kbd> saves the last minute of this log, what’s on screen and a picture of it to a folder,
            and copies its path.{" "}
            <More>
              Kept in memory until you press it, whether or not the log is on.
            </More>
          </span>
        </div>
        <button className="btn" onClick={() => void showMoments()}>
          Show in Finder
        </button>
      </Setting>
    </Group>
  );
}
