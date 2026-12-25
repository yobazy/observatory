// Settings groups that came with the Orca batch, kept out of Settings.tsx so
// that file doesn't grow further.
import { writeClipboard } from "../nebula/clipboard";
import { useState } from "react";
import { savePrefs } from "../nebula/theme";
import { setAgentTeams } from "../nebula/teamLoad";
import { flash, useAppState } from "../nebula/store";
import { syncStatusHooks } from "../nebula/statusHooksRunner";
import { LAUNCH } from "../nebula/launch";
import { KIND_LABEL } from "../nebula/status";
import { Group, More, Setting, Switch, TextSetting, Where } from "./SettingsKit";
import { setSidebarPrefs, useSidebarPrefs } from "../nebula/sidebarLayout";
import { HANDOFF_INSTRUCTION } from "../nebula/handoff";
export { AgentCliUpdates } from "./SettingsAgentCli";
export { PhoneNotifications } from "../web/PhoneNotifications";
export { MachinesPane } from "./MachinesSettings";

export const DRAFT_DEFAULT = "claude -p --no-session-persistence --strict-mcp-config --tools Read,Grep,Glob";

/** The CLI that drafts commit messages and PRs (drafting.rs). */
export function Drafting() {
  const { prefs } = useAppState();
  return (
    <Group title="Drafting messages">
      <Setting id="draft-command" stack>
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-draft">
            Draft command{" "}
            <Where />
          </label>
          <span className="setting-hint">
            The agent CLI behind Draft, beside Commit & push and Open PR.{" "}
            <More>
              It runs in the worktree with the diff on its input, and what it writes is yours to edit. Give it tools that only read; <code>--strict-mcp-config</code> keeps
              your MCP servers out of it.
            </More>
          </span>
        </div>
        <TextSetting
          id="set-draft"
          value={prefs.draftCommand ?? ""}
          placeholder={DRAFT_DEFAULT}
          suggestions={[
            DRAFT_DEFAULT,
            "claude -p --model haiku --no-session-persistence --strict-mcp-config --tools Read,Grep,Glob",
            "codex exec --sandbox read-only --skip-git-repo-check",
          ]}
          onCommit={(v) => void savePrefs({ ...prefs, draftCommand: v || undefined })}
        />
      </Setting>
    </Group>
  );
}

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
      <Setting id="status-hooks">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-status-hooks">
            Hear more from Claude Code{" "}
            <Where />
          </label>
          <span className="setting-hint">Threads show API errors, tools that keep failing, MCP questions and ended sessions.</span>
          <details className="setting-more">
            <summary>What it writes and logs</summary>
            <p>
              Five hook entries (StopFailure, PostToolUseFailure, Elicitation, ElicitationResult, SessionEnd) go into{" "}
              <code>.claude/settings.local.json</code> in every nebula worktree, beside nebula&apos;s own and tagged as
              Observatory&apos;s. In a nebula session each event adds one line to <code>~/.config/observatory/hook-events.jsonl</code>:
              the time, the thread&apos;s id, the event&apos;s name and any error text, tool name, MCP server and its question,
              end reason, and for a failed turn the start of Claude&apos;s last reply, each cut to 300 characters, never a
              tool&apos;s input. Past 512 KB it moves to <code>hook-events.jsonl.1</code>, replacing the one before. Nothing
              leaves your Mac.
            </p>
          </details>
        </div>
        <Switch id="set-status-hooks" on={on} onChange={(v) => void savePrefs({ ...prefs, statusHooks: v ? undefined : false })} />
      </Setting>
      <Setting id="status-hooks-remove">
        <div className="setting-text">
          <span className="setting-label">Remove Observatory's status hooks</span>
          <span className="setting-hint">
            Turns them off and takes them out of every worktree. nebula's hooks and your own stay.
          </span>
        </div>
        <button className="btn" disabled={busy} onClick={() => void remove()}>
          {busy ? "Removing…" : "Remove"}
        </button>
      </Setting>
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
      <Setting id="trust-preflight">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-trust-preflight">
            Trust new worktrees for the agent
          </label>
          <span className="setting-hint">
            Skips the &quot;trust this folder?&quot; question in a worktree Observatory just made.
          </span>
          <details className="setting-more">
            <summary>What it writes</summary>
            <p>
              For Claude Code, the folder&apos;s <code>hasTrustDialogAccepted</code> in <code>~/.claude.json</code>; for Codex,
              the folder in <code>~/.codex/config.toml</code>; for Cursor, a marker under <code>~/.cursor/projects</code>. Never
              for your own checkouts or your home folder.
            </p>
          </details>
        </div>
        <Switch
          id="set-trust-preflight"
          on={prefs.trustPreflight === true}
          onChange={(on) => void savePrefs({ ...prefs, trustPreflight: on || undefined })}
        />
      </Setting>
      <Setting id="agent-teams">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-agent-teams">
            Let threads work with other agents
          </label>
          <span className="setting-hint">
            A thread can start a teammate on any agent and trade messages with it.{" "}
            <More>
              The switch is set here and on every connected machine. Ask a thread to bring in Codex for a review, say: it runs <code>observatory team start</code>, and the two pass
              questions, answers and results as mail. A thread is told it has mail with one typed line, only when it&apos;s idle at
              an empty prompt. Teammates report to the thread that started them, not to you, and show over its reply box. A thread
              has four at work at most and a whole team eight, two threads send each other 30 messages an hour, and each keeps to
              its project. It puts an <code>observatory-team</code> skill in Claude Code&apos;s and Codex&apos;s skill folders, and
              keeps the mail in <code>~/.config/observatory/team</code> for 30 days. Off takes the skill away.
            </More>
          </span>
        </div>
        <Switch id="set-agent-teams" on={prefs.agentTeams === true} onChange={(on) => void setAgentTeams(on)} />
      </Setting>
      <Setting id="launch-table" stack>
        <div className="setting-text">
          <span className="setting-label">What each agent gets at launch</span>
          <span className="setting-hint">
            nebula passes the model and effort where the agent takes them.{" "}
            <More>Plan mode and permission flags wait on nebula, so a task that stops at its plan is told so in its prompt.</More>
          </span>
        </div>
        <details className="setting-more">
          <summary>Show launch flags</summary>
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
                  <td>{s.effort ? <code>{"flag" in s.effort ? s.effort.flag : `-c ${s.effort.config}`}</code> : s.kind === "cursor" ? "in its model" : "none"}</td>
                  <td>{s.planArgs ? <code>{s.planArgs.join(" ")}</code> : "prompt only"}</td>
                  <td>{s.preflightTrust ? "known" : "asks"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </Setting>
    </Group>
  );
}

/** One column, projects folding open to their tasks; or the projects
 *  sidebar and the tasks column side by side. */
export function SidebarLayoutSetting() {
  const { layout } = useSidebarPrefs();
  return (
    <Setting id="one-column-sidebar">
      <div className="setting-text">
        <label className="setting-label" htmlFor="set-river">
          One-column sidebar
        </label>
        <span className="setting-hint">
          Projects fold open in place to show their tasks.{" "}
          <More>Off, projects and tasks are two columns side by side. Either way ⌘B hides the list and leaves the rail.</More>
        </span>
      </div>
      <Switch id="set-river" on={layout === "river"} onChange={(on) => setSidebarPrefs({ layout: on ? "river" : "columns" })} />
    </Setting>
  );
}

/** How an agent hands a task to another project: the lines to give it. */
export function Handoffs() {
  const [copied, setCopied] = useState(false);
  return (
    <Group title="Handing tasks between projects">
      <Setting id="handoff" stack>
        <div className="setting-text">
          <span className="setting-label">Let agents start tasks in other projects</span>
          <span className="setting-hint">
            Put this in your global <code>~/.claude/CLAUDE.md</code> or <code>AGENTS.md</code>.{" "}
            <More>An agent that finds work for another project opens a link, and it shows here as a New task for you to check and start.</More>
          </span>
        </div>
        <pre className="handoff-text">{HANDOFF_INSTRUCTION}</pre>
        <div>
          <button
            className="btn btn-sm"
            onClick={() =>
              void writeClipboard(HANDOFF_INSTRUCTION)
                .then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                })
                .catch(() => flash("Couldn't copy it; select the text instead."))
            }
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </Setting>
    </Group>
  );
}
