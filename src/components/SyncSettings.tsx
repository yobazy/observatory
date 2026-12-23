// Settings › Projects (S87): "Keep main up to date" for every project, on
// unless turned off, and each project's own Default · On · Off. Kept by the
// machine (src-tauri sync/store.rs), so the serve on the same machine
// follows them too.
import { setSyncMode, setSyncOn, useSyncOf, useSyncOn } from "../nebula/mainSyncRunner";
import type { SyncMode } from "../nebula/mainSync";
import { More, Setting, Switch, Where } from "./SettingsKit";

export function MainSyncDefault() {
  const on = useSyncOn();
  return (
    <Setting id="main-sync-default">
      <div className="setting-text">
        <label className="setting-label" htmlFor="set-main-sync">
          Keep main up to date{" "}
          <Where />
        </label>
        <span className="setting-hint">
          Fast-forwards each project's main branch from origin, only when that's safe.{" "}
          <More>
            Every 15 minutes, on focus, after a PR merges and before New task. Never with uncommitted changes, commits origin lacks, or a rebase or merge under way. A
            project it skips shows ↓ on its row, with why.
          </More>
        </span>
      </div>
      <Switch id="set-main-sync" on={on !== false} onChange={(v) => void setSyncOn(v)} />
    </Setting>
  );
}

const MODES: { id: SyncMode; label: string }[] = [
  { id: "default", label: "Default" },
  { id: "on", label: "On" },
  { id: "off", label: "Off" },
];

export function ProjectMainSync({ repo }: { repo: string }) {
  const s = useSyncOf(repo);
  const global = useSyncOn() !== false;
  const mode = s?.mode ?? "default";
  return (
    <Setting id="project-main-sync">
      <div className="setting-text">
        <span className="setting-label" id="proj-main-sync">
          Keep main up to date
        </span>
        <span className="setting-hint">
          Fast-forwards its main branch from origin when it&apos;s safe.
        </span>
      </div>
      <span className="segmented segmented-sm" role="radiogroup" aria-labelledby="proj-main-sync">
        {MODES.map((m) => (
          <button type="button" key={m.id} role="radio" aria-checked={mode === m.id} className={mode === m.id ? "is-on" : ""} onClick={() => void setSyncMode(repo, m.id)}>
            {m.id === "default" ? `Default (${global ? "on" : "off"})` : m.label}
          </button>
        ))}
      </span>
    </Setting>
  );
}
