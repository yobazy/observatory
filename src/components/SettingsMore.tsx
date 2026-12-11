// Settings groups that came with the Orca batch, kept out of Settings.tsx so
// that file doesn't grow further.
import { useState } from "react";
import { savePrefs } from "../nebula/theme";
import { flash, useAppState } from "../nebula/store";
import { syncStatusHooks } from "../nebula/statusHooksRunner";
import { previewCleanup } from "../nebula/cleanupRunner";
import { verdictText, type CleanupPolicy, type KeepWhen, type Verdict } from "../nebula/cleanupPolicy";
import { LAUNCH, NEEDS_ARGS } from "../nebula/launch";
import { KIND_LABEL } from "../nebula/status";
import { Group, Setting, Switch, TextSetting } from "./SettingsKit";
import { setSidebarPrefs, useSidebarPrefs } from "../nebula/sidebarLayout";
import { badPeers } from "../nebula/machines";
import { HANDOFF_INSTRUCTION } from "../nebula/handoff";
export { AgentCliUpdates } from "./SettingsAgentCli";
export { PhoneNotifications } from "../web/PhoneNotifications";

export const DRAFT_DEFAULT = "claude -p --no-session-persistence --strict-mcp-config --tools Read,Grep,Glob";

/** The CLI that drafts commit messages and PRs (drafting.rs). */
export function Drafting() {
  const { prefs } = useAppState();
  return (
    <Group title="Drafting messages">
      <Setting id="draft-command">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-draft">
            Draft command
          </label>
          <span className="setting-hint">
            Draft beside Commit & push and Open PR runs this in the worktree with the diff on its input, and puts
            what it writes in a box for you to edit. Give it tools that only read; <code>--strict-mcp-config</code> keeps
            your MCP servers out of it.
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

/** Old worktrees cleaning themselves up (cleanupPolicy.ts), with the list
 *  of what would go and why to OK before the first automatic run. */
export function WorktreeCleanup() {
  const { prefs, worktrees } = useAppState();
  const policy = prefs.cleanup ?? {};
  const [list, setList] = useState<Verdict[] | null>(null);
  const [busy, setBusy] = useState(false);
  const save = (next: CleanupPolicy) => {
    // A changed policy is a new list to OK, and so is turning it back on:
    // what's due after weeks off isn't the list you OK'd then.
    const changed =
      next.on !== policy.on || next.merged !== policy.merged || next.idleDays !== policy.idleDays || next.keepWhen !== policy.keepWhen;
    void savePrefs({ ...prefs, cleanup: { ...next, ...(changed ? { confirmed: false } : {}) } });
    setList(null);
  };
  const look = async () => {
    setBusy(true);
    try {
      setList(await previewCleanup());
    } finally {
      setBusy(false);
    }
  };
  const going = list?.filter((v) => !v.keep) ?? [];
  return (
    <Group title="Old worktrees">
      <Setting id="cleanup">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-cleanup">
            Clean up old worktrees on their own
          </label>
          <span className="setting-hint">
            Removes a worktree and its branch once it's done with. Never the main checkout, one with a thread still open,
            uncommitted or unpushed work, a pinned thread, or anything outside the project's worktree folder. You see
            the list and OK it before the first one goes.
          </span>
        </div>
        <Switch id="set-cleanup" on={policy.on === true} onChange={(on) => save({ ...policy, on: on || undefined })} />
      </Setting>
      {policy.on && (
        <>
          <Setting id="cleanup-merged">
            <div className="setting-text">
              <label className="setting-label" htmlFor="set-cleanup-merged">
                When its PR merged
              </label>
              <span className="setting-hint">At the commit checked out, so nothing after the merge is lost.</span>
            </div>
            <Switch id="set-cleanup-merged" on={policy.merged !== false} onChange={(on) => save({ ...policy, merged: on ? undefined : false })} />
          </Setting>
          <Setting id="cleanup-idle">
            <div className="setting-text">
              <label className="setting-label" htmlFor="set-cleanup-days">
                When nobody has touched it for
              </label>
              <span className="setting-hint">Days since a thread there last moved or its last commit. Empty: never on age alone.</span>
            </div>
            <span className="budget-input">
              <input
                id="set-cleanup-days"
                key={policy.idleDays ?? "never"}
                className="setting-input"
                type="number"
                min={1}
                step={1}
                placeholder="never"
                defaultValue={policy.idleDays ?? ""}
                onBlur={(e) => {
                  const n = Math.floor(Number(e.target.value));
                  const next = e.target.value && n > 0 ? n : undefined;
                  if (next !== (policy.idleDays ?? undefined)) save({ ...policy, idleDays: next });
                }}
              />
              days
            </span>
          </Setting>
          <Setting id="cleanup-keep">
            <div className="setting-text">
              <span className="setting-label" id="cleanup-keep-label">
                Keep one that has
              </span>
              <span className="setting-hint">Files git ignores are things like a .env; build output and node_modules don't count.</span>
            </div>
            <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="cleanup-keep-label">
              {KEEP_CHOICES.map((o) => {
                const on = (policy.keepWhen ?? "any-local-files") === o.id;
                return (
                  <button key={o.id} role="radio" aria-checked={on} className={on ? "is-on" : ""} onClick={() => save({ ...policy, keepWhen: o.id })}>
                    {o.label}
                  </button>
                );
              })}
            </div>
          </Setting>
          <Setting id="cleanup-list" stack>
            <div className="setting-text">
              <span className="setting-label">
                {policy.confirmed ? "Running on its own" : "What it would remove now"}
              </span>
              <span className="setting-hint">
                {policy.confirmed
                  ? "Due worktrees go every 10 minutes or so. Check what's due now:"
                  : "Nothing goes until you OK this list. Untick nothing here: change the rules above instead."}
              </span>
            </div>
            <div className="setting-inline">
              <button className="btn btn-sm" disabled={busy} onClick={() => void look()}>
                {busy ? "Checking…" : list ? "Check again" : `Check ${Object.keys(worktrees).length} worktrees`}
              </button>
              {list && !policy.confirmed && (
                <button className="btn btn-sm btn-primary" onClick={() => void savePrefs({ ...prefs, cleanup: { ...policy, confirmed: true } })}>
                  {going.length ? `OK, remove these ${going.length} and keep cleaning up` : "OK, clean up from now on"}
                </button>
              )}
            </div>
            {list && (
              <ul className="cleanup-list">
                {list.length === 0 && <li className="setting-hint">No worktree matches the rules now.</li>}
                {list.map((v) => (
                  <li key={v.worktreeId} className={v.keep ? "is-kept" : "is-going"}>
                    <code>{v.branch}</code> {verdictText(v)}
                  </li>
                ))}
              </ul>
            )}
          </Setting>
        </>
      )}
    </Group>
  );
}

const KEEP_CHOICES: { id: KeepWhen; label: string }[] = [
  { id: "any-local-files", label: "Any local files" },
  { id: "uncommitted", label: "Uncommitted work" },
];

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
            Hear more from Claude Code
          </label>
          <span className="setting-hint">
            On, Observatory writes five hook entries (StopFailure, PostToolUseFailure, Elicitation,
            ElicitationResult, SessionEnd) into <code>.claude/settings.local.json</code> in every nebula worktree, beside
            nebula's own and tagged as Observatory's, so a thread shows when its turn ended on an API error (a limit,
            an overload), when a tool keeps failing, when an MCP server asks you something, and when its session ended.
            In a nebula session each event adds one line to <code>~/.config/observatory/hook-events.jsonl</code>: the
            time, the thread's id, the event's name and any error text, tool name, MCP server and its question, end
            reason, and for a failed turn the start of Claude's last reply, each cut to 300 characters, never a tool's
            input. Past 512 KB it moves to <code>hook-events.jsonl.1</code>, replacing the one before. Nothing leaves
            your Mac.
          </span>
        </div>
        <Switch id="set-status-hooks" on={on} onChange={(v) => void savePrefs({ ...prefs, statusHooks: v ? undefined : false })} />
      </Setting>
      <Setting id="status-hooks-remove">
        <div className="setting-text">
          <span className="setting-label">Remove Observatory's status hooks</span>
          <span className="setting-hint">
            Takes Observatory's five entries out of every worktree's <code>.claude/settings.local.json</code> and turns
            them off. nebula's hooks and your own stay.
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
      </Setting>
      <Setting id="launch-table" stack>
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
          Projects fold open in place to show their tasks, By status groups them by what needs you (⇧⌘S), and ⌘B shrinks it to icons. Off, projects and
          tasks are two columns side by side.
        </span>
      </div>
      <Switch id="set-river" on={layout === "river"} onChange={(on) => setSidebarPrefs({ layout: on ? "river" : "columns", rail: false })} />
    </Setting>
  );
}

/** The machine switch under the thread list (machines.tsx): the other
 *  machines whose Observatory pages it offers. */
export function MachinesSetting() {
  const { prefs } = useAppState();
  const bad = badPeers(prefs.machines);
  return (
    <Group title="Other machines">
      <Setting id="machines">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-machines">
            Machines to switch to
          </label>
          <span className="setting-hint">
            Each one running <code>observatory serve</code>, as name=address, comma between them. They show as chips
            under the thread list beside This Mac, and a click opens that machine&apos;s threads in their own window.
            {bad.length > 0 && ` Not understood: ${bad.join(", ")}. Write it as pc=https://pc.example.ts.net:7443.`}
          </span>
        </div>
        <TextSetting
          id="set-machines"
          value={prefs.machines ?? ""}
          placeholder="pc=https://pc.example.ts.net:7443"
          onCommit={(v) => void savePrefs({ ...prefs, machines: v || undefined })}
        />
      </Setting>
    </Group>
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
            Put this in your global <code>~/.claude/CLAUDE.md</code> or <code>AGENTS.md</code>. An agent that finds work for
            another project opens a link, and it shows here as a New task for you to check and start.
          </span>
        </div>
        <pre className="handoff-text">{HANDOFF_INSTRUCTION}</pre>
        <div>
          <button
            className="btn btn-sm"
            onClick={() =>
              void navigator.clipboard
                .writeText(HANDOFF_INSTRUCTION)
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
