// Over the task box in New task and under Home's, before anything is written:
// the agent the task would start on isn't installed on this Mac, with the way
// to put that right (agentsHere.ts). Someone with another agent is offered
// that one, not told to install Claude Code.
import { useState } from "react";
import { agentName, installStep, missingAgent, type Installable } from "../nebula/agentsHere";
import { lookForAgents, useAgentsHere } from "../nebula/agentsHereNow";
import { readSettings } from "../nebula/client";
import { writeClipboard } from "../nebula/clipboard";
import { settingsStem } from "../nebula/harnesses";
import { writeSetting } from "../nebula/settings";
import { flash } from "../nebula/store";
import type { AgentKind } from "../nebula/types";
import { openLink } from "./Run";
import "./agentMissing.css";

/** A line for Terminal, with Copy. */
function Line({ command }: { command: string }) {
  const copy = () =>
    writeClipboard(command).then(
      () => flash("Copied. Paste it into Terminal and press Return.", 4000),
      () => flash("Couldn't copy it: select the line and press ⌘C."),
    );
  return (
    <div className="agent-missing-line">
      <code>{command}</code>
      <button type="button" className="btn btn-sm" onClick={() => void copy()}>
        Copy
      </button>
    </div>
  );
}

export function AgentMissing({ kind, onUse }: {
  /** The agent the task would start on. */
  kind: AgentKind;
  /** Another was picked, for this task and new ones: with the settings that now say so. */
  onUse: (kind: AgentKind, settings: Record<string, unknown>) => void;
}) {
  const here = useAgentsHere(kind);
  const missing = missingAgent(here, kind);
  const [other, setOther] = useState<Installable | null>(null);
  const [looked, setLooked] = useState<"now" | "still" | null>(null);
  if (!here || !missing) return null;
  const name = agentName(kind);

  async function use(k: AgentKind) {
    try {
      await writeSetting(`${settingsStem(k)}_enabled`, true);
      await writeSetting("quick_prompt_kind", settingsStem(k));
      onUse(k, await readSettings());
      flash(`New tasks start on ${agentName(k)} now. Settings › Agents changes it.`, 4000);
    } catch (e) {
      flash(`Couldn't change the agent: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function again() {
    setLooked("now");
    const got = await lookForAgents();
    const still = !!missingAgent(got, kind);
    if (!still) flash(`${name} is installed. Not signed in yet? Run it once in Terminal first.`, 5000);
    setLooked(still ? "still" : null);
  }

  const which = missing.is === "none" ? (other ?? missing.first) : null;
  const step = which && installStep(which, here);
  const others = missing.is === "none" ? [] : missing.others;
  return (
    <div className="agent-missing" role="status">
      {missing.is === "other" && (
        <p>
          This would start on {name}, which isn't installed on this Mac. {others.length === 1 ? `${agentName(others[0])} is.` : "These are:"}
        </p>
      )}
      {missing.is === "path" && (
        <>
          <p>
            {name} is installed, but in a folder your Mac doesn't look in for programs.{" "}
            {missing.command ? "Paste this into Terminal to add it:" : "Add ~/.local/bin to your shell's PATH."}
          </p>
          {missing.command && <Line command={missing.command} />}
        </>
      )}
      {which && step && (
        <>
          <p>
            <strong>Install a coding agent first.</strong> Observatory runs your tasks on one, and this Mac has none yet. To install {agentName(which)}, paste this into Terminal:
          </p>
          <Line command={step.command} />
          <p>
            When it's done, open a new Terminal window, run <code>{which}</code> once and sign in.
          </p>
        </>
      )}
      <div className="agent-missing-do">
        {others.map((k) => (
          <button key={k} type="button" className="btn btn-sm" onClick={() => void use(k)}>
            Use {agentName(k)}
          </button>
        ))}
        <button type="button" className="btn btn-sm" disabled={looked === "now"} onClick={() => void again()}>
          {looked === "now" ? "Checking…" : "Check again"}
        </button>
        {which && step && (
          <>
            <button type="button" className="link-btn" onClick={() => setOther(which === "claude" ? "codex" : "claude")}>
              Install {agentName(which === "claude" ? "codex" : "claude")} instead
            </button>
            <button type="button" className="link-btn" onClick={() => void openLink(step.help)}>
              Setup help
            </button>
          </>
        )}
        {looked === "still" && <span className="agent-missing-still">Not found yet.</span>}
      </div>
    </div>
  );
}
