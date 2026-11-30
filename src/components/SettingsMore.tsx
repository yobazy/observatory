// Settings groups that came with the Orca batch, kept out of Settings.tsx so
// that file doesn't grow further.
import { savePrefs } from "../nebula/theme";
import { useAppState } from "../nebula/store";
import { LAUNCH, NEEDS_ARGS } from "../nebula/launch";
import { KIND_LABEL } from "../nebula/status";
import { Group, Switch } from "./Settings";

/** How agents are started (launch.ts): the folder-trust preflight, and what
 *  reaches each CLI today. */
export function StartingAgents() {
  const { prefs } = useAppState();
  const kinds = Object.values(LAUNCH).filter((s) => s.bin);
  return (
    <Group title="Starting agents">
      <div className="setting">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-trust-preflight">
            Trust new worktrees for the agent
          </label>
          <span className="setting-hint">
            Before an agent starts in a worktree Observatory just made, mark the folder as trusted the way its CLI
            would, so the task's prompt isn't held up by a "trust this folder?" menu. For Claude Code this writes
            the folder's <code>hasTrustDialogAccepted</code> into <code>~/.claude.json</code>; for Codex it adds the
            folder to <code>~/.codex/config.toml</code>; for Cursor it adds a marker under{" "}
            <code>~/.cursor/projects</code>. Never for your own checkouts or your home folder.
          </span>
        </div>
        <Switch
          id="set-trust-preflight"
          on={prefs.trustPreflight === true}
          onChange={(on) => void savePrefs({ ...prefs, trustPreflight: on || undefined })}
        />
      </div>
      <div className="setting setting-stack">
        <div className="setting-text">
          <span className="setting-label">What each agent gets at launch</span>
          <span className="setting-hint">
            nebula passes the model and effort today. Plan mode and permission flags are known for these CLIs but
            wait on nebula ({NEEDS_ARGS}), so a task that stops at its plan is told so in its prompt instead.
          </span>
        </div>
        <table className="launch-table">
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col">Model</th>
              <th scope="col">Effort</th>
              <th scope="col">Plan mode</th>
              <th scope="col">Trust</th>
            </tr>
          </thead>
          <tbody>
            {kinds.map((s) => (
              <tr key={s.kind}>
                <th scope="row">{KIND_LABEL[s.kind]}</th>
                <td>{s.modelFlag ? <code>{s.modelFlag}</code> : "none"}</td>
                <td>{s.effort ? <code>{"flag" in s.effort ? s.effort.flag : `-c ${s.effort.config}`}</code> : "none"}</td>
                <td>{s.planArgs ? <code>{s.planArgs.join(" ")}</code> : "prompt only"}</td>
                <td>{s.preflightTrust ? "known" : "asks"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Group>
  );
}
