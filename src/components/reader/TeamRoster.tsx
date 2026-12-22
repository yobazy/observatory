// The agents a thread works with (team.ts), over its reply box: folded to a
// line saying how they stand, and opened, a row each with the last thing
// said, Open to go to its thread and Stop while its turn runs. Nothing for a
// thread that works alone, or while Settings › Agents has it off.
import { useMemo } from "react";
import { stopTurn } from "../../nebula/actions";
import { KIND_LABEL } from "../../nebula/harnesses";
import { useAppState } from "../../nebula/store";
import { needsLook, roster, rosterLine, type Mate } from "../../nebula/team";
import { useTeam } from "../../nebula/teamLoad";
import type { Agent, AgentKind } from "../../nebula/types";
import { selectAgent } from "../selectAgent";
import "./team.css";

const TIE: Record<Mate["tie"], string> = {
  started: "",
  starter: "started this thread",
  under: "started by a teammate",
  peer: "traded messages",
};

export function TeamRoster({ agent }: { agent: Agent }) {
  const { agents, prefs } = useAppState();
  const team = useTeam(prefs.agentTeams === true ? agent.id : null);
  const mates = useMemo(() => roster(team, agent.id, agents, (kind) => KIND_LABEL[kind as AgentKind] ?? kind), [team, agent.id, agents]);
  if (!mates.length) return null;
  return (
    <details className={`rd-open rd-team${needsLook(mates) ? " is-held" : ""}`}>
      <summary>
        <span className="rd-team-line">{rosterLine(mates)}</span>
        <span className="rd-open-fold" aria-hidden />
      </summary>
      <ul className="rd-team-list" aria-label={`Agents ${agent.name} works with`}>
        {mates.map((m) => {
          const thread = agents[m.id];
          return (
            <li key={m.id} className="rd-team-row">
              <span className={`rd-team-dot is-${m.state}`} aria-hidden />
              <span className="rd-team-who">
                <b>{m.name}</b>
                {m.agent && <span className="rd-team-agent">{m.agent}</span>}
              </span>
              <span className={`rd-team-state is-${m.state}`}>
                {m.word}
                {TIE[m.tie] && <span className="rd-team-tie"> · {TIE[m.tie]}</span>}
              </span>
              <span className="rd-team-acts">
                {thread && m.canStop && (
                  <button className="link-btn" onClick={() => void stopTurn(thread)} title={`Stop ${m.name}'s turn (Esc in its terminal)`}>
                    Stop
                  </button>
                )}
                {thread && !thread.archived && (
                  <button className="link-btn" onClick={() => selectAgent(thread)} aria-label={`Open ${m.name}`}>
                    Open
                  </button>
                )}
              </span>
              {m.last && (
                <span className="rd-team-last" title={m.last}>
                  {m.last}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
