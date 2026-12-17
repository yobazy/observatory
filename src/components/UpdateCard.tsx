// The app update card, low in the sidebar: it asks before anything
// downloads (Update, or × for not this version), shows the download's
// progress, then says it's preparing and restarts into the new version.
// The flow follows Orca's update card (MIT, Copyright (c) 2026 Lovecast
// Inc.): src/renderer/src/components/maintenance/update-card/.
import { useState } from "react";
import { dismissUpdate, downloadUpdate, restartToUpdate, useUpdateOffer } from "../nebula/updates";
import "./updateCard.css";

export function UpdateCard() {
  const update = useUpdateOffer();
  const [open, setOpen] = useState(false);
  if (update.kind !== "available" && update.kind !== "downloading" && update.kind !== "preparing" && update.kind !== "ready") return null;
  const notes = update.notes.length > 0 && (
    <>
      <button className="update-whats-new" aria-expanded={open} aria-controls="update-notes" onClick={() => setOpen((o) => !o)}>
        {open ? "Hide what's new" : "What's new"}
      </button>
      {open && (
        <ul className="update-notes" id="update-notes">
          {update.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </>
  );
  if (update.kind === "available")
    return (
      <aside className="update-card" aria-label="Update available">
        <button className="icon-btn update-card-close" onClick={() => dismissUpdate(update.version)} title="Not now: Settings › Updates still has it" aria-label="Dismiss update">
          ×
        </button>
        <p className="update-card-title">Update available</p>
        <p className="update-card-line">Observatory {update.version} is ready to download. Your agents keep running while it restarts.</p>
        {notes}
        <button className="btn btn-primary" onClick={() => void downloadUpdate()}>
          Update
        </button>
      </aside>
    );
  if (update.kind === "downloading") {
    const pct = update.percent;
    return (
      <aside className="update-card" aria-label="Downloading update" role="status">
        <p className="update-card-title">Downloading {update.version}</p>
        <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined} aria-label="Download progress">
          <span className={pct == null ? "update-progress-fill is-unknown" : "update-progress-fill"} style={pct == null ? undefined : { transform: `scaleX(${pct / 100})` }} />
        </div>
        <p className="update-card-line is-faint">{pct == null ? "Downloading…" : `Downloading… ${pct}%`}</p>
        {notes}
      </aside>
    );
  }
  if (update.kind === "preparing")
    return (
      <aside className="update-card" aria-label="Preparing update" role="status" aria-busy="true">
        <p className="update-card-title">
          <span className="cli-update-spin" aria-hidden />
          Preparing your update
        </p>
        <p className="update-card-line is-faint">Saving where you are, then restarting into {update.version}.</p>
      </aside>
    );
  return (
    <aside className="update-card" aria-label="Ready to install">
      <p className="update-card-title">Ready to install</p>
      <p className="update-card-line">Observatory {update.version} is downloaded. Restart when you're ready; your agents keep running.</p>
      {notes}
      <button className="btn btn-primary" onClick={() => void restartToUpdate()}>
        Restart to update
      </button>
    </aside>
  );
}
