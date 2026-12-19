// Settings › Agents › Agent CLI updates: the switch for the check
// (agentCli.ts), Check now, and what the last check found. Observatory's own
// updates are Settings › Updates (updates.ts).
import { savePrefs } from "../nebula/theme";
import { useAppState } from "../nebula/store";
import { checkAgentClis, updateAgentCli, useAgentCli } from "../nebula/agentCli";
import { statusLine } from "../nebula/agentCliCheck";
import { Group, More, Setting, Switch } from "./SettingsKit";

export function AgentCliUpdates() {
  const { prefs } = useAppState();
  const { clis, checking, checkedAt, runs } = useAgentCli();
  const on = prefs.agentCliCheck !== false;
  return (
    <Group title="Agent CLI updates">
      <Setting id="agent-cli-check">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-agent-cli-check">
            Tell me when an agent CLI has an update
          </label>
          <span className="setting-hint">
            Checks Claude Code, Codex, Pi and OpenCode after launch and daily. Nothing updates until you click.{" "}
            <More>
              It offers to update each the way it was installed (npm, Homebrew or the CLI's own updater). Running threads keep their version; new threads use
              the new one.
            </More>
          </span>
        </div>
        <Switch id="set-agent-cli-check" on={on} onChange={(v) => void savePrefs({ ...prefs, agentCliCheck: v ? undefined : false })} />
      </Setting>
      <Setting id="agent-cli-check-now">
        <div className="setting-text">
          <span className="setting-label">Check agent CLIs now</span>
          <span className="setting-hint is-shown">
            {checkedAt
              ? `Last checked at ${new Date(checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
              : "Not checked yet since Observatory opened."}
          </span>
          {clis.length > 0 && (
            <ul className="cli-check-list">
              {clis.map((c) => (
                <li key={c.id}>
                  {c.name} {statusLine(c)}
                  {c.newer && c.runnable && !runs[c.id] && (
                    <>
                      {" · "}
                      <button className="link-btn" onClick={() => void updateAgentCli(c.id)}>
                        Update
                      </button>
                    </>
                  )}
                  {runs[c.id]?.kind === "running" && " · updating…"}
                </li>
              ))}
            </ul>
          )}
        </div>
        <button className="btn" disabled={checking} onClick={() => void checkAgentClis(true)}>
          {checking ? "Checking…" : "Check now"}
        </button>
      </Setting>
    </Group>
  );
}
