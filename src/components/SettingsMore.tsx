// Settings groups that came with the Orca batch, kept out of Settings.tsx so
// that file doesn't grow further.
import { useState } from "react";
import { savePrefs } from "../nebula/theme";
import { flash, useAppState } from "../nebula/store";
import { syncStatusHooks } from "../nebula/statusHooksRunner";
import { LAUNCH, NEEDS_ARGS } from "../nebula/launch";
import { KIND_LABEL } from "../nebula/status";
import { Group, Switch } from "./Settings";

/** Observatory's own Claude Code hooks for status (status_hooks.rs). */
export function StatusHooks() {
  const { prefs } = useAppState();
  const [busy, setBusy] = useState(false);
  const on = prefs.statusHooks !== false;
  const remove = async () => {
    setBusy(true);
    try {
      await savePrefs({ ...prefs, statusHooks: false });
      const n = await syncStatusHooks(false);
      flash(n ? `Took the status hooks out of ${n} worktree${n === 1 ? "" : "s"}` : "No worktree had them");
    } catch (e) {
      flash(`Couldn't take them all out: ${e instanceof Error ? e.message : String(e)}`, 6000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Group title="Status hooks">
      <div className="setting">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-status-hooks">
            Hear more from Claude Code
          </label>
          <span className="setting-hint">
            Adds hooks beside nebula's in each worktree's <code>.claude/settings.local.json</code>, so a thread shows when
            its turn ended on an API error (a limit, an overload), when a tool keeps failing, when an MCP server asks
            you something, and when its session ended. They write a line to a file this app reads, in the background,
            and only in nebula sessions.
          </span>
        </div>
        <Switch id="set-status-hooks" on={on} onChange={(v) => void savePrefs({ ...prefs, statusHooks: v ? undefined : false })} />
      </div>
      <div className="setting">
        <div className="setting-text">
          <span className="setting-label">Remove Observatory's status hooks</span>
          <span className="setting-hint">Takes them out of every worktree's settings and turns them off. Other hooks stay.</span>
        </div>
        <button className="btn" disabled={busy} onClick={() => void remove()}>
          {busy ? "Removing…" : "Remove"}
        </button>
      </div>
    </Group>
  );
}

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
