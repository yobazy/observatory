// Settings › Sessions › Worktrees: each machine cleaning up its own merged
// worktrees (S160), with a switch apiece, what went lately and what stays.
// The machine keeps the switch and does the work (src-tauri autoclean/).
import { useEffect, useState } from "react";
import { readAutoclean, setAutoclean, useAutoclean, type AutocleanState } from "../nebula/autocleanNote";
import { relativeTime } from "../nebula/status";
import { useAppState } from "../nebula/store";
import { More, Setting, Switch } from "./SettingsKit";

const RUNS = {
  serve: "With this app closed too",
  app: "While this app is open",
};

function MachineRow({ name, machine, s }: { name: string; machine: string; s: AutocleanState }) {
  const { prs } = useAppState();
  const [open, setOpen] = useState(false);
  // Only the ones whose pull request merged: the rest are simply in use.
  const stays = s.kept.filter((k) => {
    const pr = prs[k.worktree];
    return pr?.kind === "found" && pr.pr.state === "merged";
  });
  const some = s.log.length + stays.length > 0;
  const id = `set-autoclean-${machine || "here"}`;
  return (
    <div className="autoclean-machine">
      <div className="autoclean-row">
        <div className="setting-text">
          <label className="setting-label" htmlFor={id}>
            {name}
          </label>
          <span className="setting-hint">
            {s.on ? (s.runner ? RUNS[s.runner] : "Nothing is watching right now") : "Merged worktrees stay until you remove them"}
            {some && (
              <>
                {" · "}
                <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                  {open ? "Hide" : "Show"} {[s.log.length && `${s.log.length} removed`, stays.length && `${stays.length} kept`].filter(Boolean).join(", ")}
                </button>
              </>
            )}
          </span>
        </div>
        <Switch id={id} on={s.on} onChange={(on) => void setAutoclean(machine, on)} />
      </div>
      {open && some && (
        <ul className="cleanup-list">
          {stays.map((k) => (
            <li key={k.worktree} className="is-kept">
              <code>{k.path.split("/").pop()}</code> stays: {k.why}
            </li>
          ))}
          {s.log.map((r) => (
            <li key={`${r.worktree}.${r.at}`} title={r.threads.map((t) => t.name).join(", ")}>
              <code>{r.branch}</code> removed: {r.why}
              {r.note && ` (${r.note})`} · {relativeTime(r.at)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AutoClean() {
  const { prefs } = useAppState();
  const all = useAutoclean();
  useEffect(() => void readAutoclean(), []);
  const machines = Object.keys(all).sort();
  return (
    <Setting id="autoclean" stack>
      <div className="setting-text">
        <span className="setting-label">Clean up merged worktrees on their own</span>
        <span className="setting-hint">
          Once a change has merged and its threads have been quiet for 30 minutes, the threads are archived and the worktree goes.{" "}
          <More>
            It stays with anything unsaved or newer than what merged, a pinned or flagged thread, a message you haven&apos;t sent, a thread that stopped on an
            error or a limit, or a question you haven&apos;t answered. Never the main checkout, or a branch with commits that didn&apos;t merge. The
            conversations stay on disk.
          </More>
        </span>
      </div>
      <div className="autoclean-machines">
        {machines.map((m) => (
          <MachineRow key={m} machine={m} name={m || prefs.machineName?.trim() || "This machine"} s={all[m]} />
        ))}
        {!machines.length && <span className="setting-hint">No machine has said yet.</span>}
      </div>
    </Setting>
  );
}
