// Settings › Updates: the version you're on, a check, Restart now once one is
// installed, and whether an installed one applies itself at a quiet moment
// (S115, quietUpdate.ts) or waits to be asked.
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Group, Setting } from "./SettingsKit";
import { isPreview } from "../nebula/client";
import { IS_WEB } from "../web/platform";
import { useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { checkForUpdates, DEV_APP, restartToUpdate, useUpdated, useUpdateState } from "../nebula/updates";
import { installMode, type InstallMode } from "../nebula/quietUpdate";

const MODES: { id: InstallMode; label: string }[] = [
  { id: "quiet", label: "Automatically at a quiet moment" },
  { id: "ask", label: "Ask me first" },
];

export function Updates() {
  const { prefs } = useAppState();
  const mode = installMode(prefs);
  const update = useUpdateState();
  const updated = useUpdated();
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!isPreview()) void getVersion().then(setVersion).catch(() => {});
  }, []);
  const status = DEV_APP
    ? `Built from main at ${import.meta.env.VITE_OBSERVATORY_COMMIT ?? "?"}, and rebuilt after each merge (scripts/dev-app.sh). Quit it to switch to a new build.`
    : update.kind === "checking"
      ? "Checking…"
      : update.kind === "downloading"
        ? `Downloading ${update.version}${update.percent != null ? ` (${update.percent}%)` : ""}…`
        : update.kind === "ready"
          ? mode === "quiet"
            ? `${update.version} is installed. It starts the next time you step away from the Mac or close the window, where you left off; your agents keep running.`
            : `${update.version} is installed. Restart to use it; your agents keep running.`
          : update.kind === "error"
            ? `The last check failed: ${update.message}`
            : updated
              ? `Updated to ${updated.version}.${updated.notes.length ? " What's new:" : ""}`
              : update.kind === "current"
                ? "You're on the latest version."
                : "Checked soon after launch and every few hours.";
  const notes = update.kind === "ready" || update.kind === "downloading" ? update.notes : updated && update.kind !== "error" ? updated.notes : [];
  return (
    <Group>
      <Setting id="updates">
        <div className="setting-text">
          <span className="setting-label">Observatory {DEV_APP ? "Dev " : ""}{version ?? updated?.version ?? ""}</span>
          <span className="setting-hint is-shown">{status}</span>
          {notes.length > 0 && (
            <ul className="update-notes update-notes-settings">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
        {DEV_APP ? null : update.kind === "ready" ? (
          <button className="btn btn-primary" onClick={() => void restartToUpdate()}>
            Restart now
          </button>
        ) : (
          <button
            className="btn"
            disabled={update.kind === "checking" || update.kind === "downloading"}
            onClick={() => void checkForUpdates(true)}
          >
            Check for updates
          </button>
        )}
      </Setting>
      {/* The web build's hub updates by rebuilding, not from the page. */}
      {!IS_WEB && !DEV_APP && (
        <Setting id="install-updates">
          <div className="setting-text">
            <span className="setting-label" id="install-updates-label">
              Install updates
            </span>
            <span className="setting-hint">
              At a quiet moment: with the window closed, or 2 minutes away from the Mac, and nothing half-typed on screen, the app restarts into
              the new version and opens where you were. Ask me first waits for Restart now.
            </span>
          </div>
          <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="install-updates-label">
            {MODES.map((o) => (
              <button
                key={o.id}
                role="radio"
                aria-checked={mode === o.id}
                className={mode === o.id ? "is-on" : ""}
                onClick={() => void savePrefs({ ...prefs, installUpdates: o.id === "quiet" ? undefined : o.id })}
              >
                {o.label}
              </button>
            ))}
          </div>
        </Setting>
      )}
    </Group>
  );
}
