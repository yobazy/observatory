// Settings › Updates: the version you're on, a check, and Update once one is
// found: it downloads with its progress showing, then restarts into it.
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Group, Setting } from "./SettingsKit";
import { isPreview } from "../nebula/client";
import { checkForUpdates, DEV_APP, downloadUpdate, restartToUpdate, useUpdated, useUpdateState } from "../nebula/updates";

export function Updates() {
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
      : update.kind === "available"
        ? `${update.version} is available. Update downloads it, then restarts where you left off; your agents keep running.`
        : update.kind === "downloading"
          ? `Downloading ${update.version}${update.percent != null ? ` (${update.percent}%)` : ""}…`
          : update.kind === "preparing"
            ? `Preparing your update: restarting into ${update.version}…`
            : update.kind === "ready"
              ? `${update.version} is installed. Restart to use it; your agents keep running.`
              : update.kind === "error"
                ? `The last check failed: ${update.message}`
                : updated
                  ? `Updated to ${updated.version}.${updated.notes.length ? " What's new:" : ""}`
                  : update.kind === "current"
                    ? "You're on the latest version."
                    : "Checked soon after launch and every few hours.";
  const notes = update.kind === "available" || update.kind === "downloading" || update.kind === "preparing" || update.kind === "ready" ? update.notes : updated && update.kind !== "error" ? updated.notes : [];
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
        {DEV_APP ? null : update.kind === "available" ? (
          <button className="btn btn-primary" onClick={() => void downloadUpdate()}>
            Update
          </button>
        ) : update.kind === "ready" ? (
          <button className="btn btn-primary" onClick={() => void restartToUpdate()}>
            Restart now
          </button>
        ) : (
          <button
            className="btn"
            disabled={update.kind === "checking" || update.kind === "downloading" || update.kind === "preparing"}
            onClick={() => void checkForUpdates(true)}
          >
            Check for updates
          </button>
        )}
      </Setting>
    </Group>
  );
}
