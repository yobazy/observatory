// The threads a lead's reply names (threadMentions.ts), under it as small
// chips, as the phone has them: each thread's dot, title and project, and a
// click opens it.
import { useMemo } from "react";
import { replyThreads } from "../nebula/threadMentions";
import { useAppState } from "../nebula/store";
import type { Entry } from "../nebula/transcript";
import { AgentDot } from "./StatusDot";
import { openThread } from "./ChatLines";
import "./threadChips.css";

export function ThreadChips({ leadId, projectId, n, text, entries }: { leadId: string; projectId: string | null; n: number; text: string; entries?: readonly Entry[] }) {
  const state = useAppState();
  const { agents, worktrees, projects } = state;
  const found = useMemo(() => {
    // Every machine's threads are in one world here: one machine.
    const said = entries?.some((e) => e.n === n && e.kind === "claude") ? entries : [{ n, kind: "claude", text, steps: [] }];
    return replyThreads(said, n, [{ hostId: "", world: { agents, worktrees, projects } }], { here: "", skip: [leadId], projectId });
  }, [entries, n, text, agents, worktrees, projects, leadId, projectId]);
  if (!found.length) return null;
  return (
    <div className="chat-threads">
      {found.map((t) => {
        const agent = agents[t.agentId];
        if (!agent) return null;
        return (
          <button key={t.agentId} type="button" className="chat-thread" onClick={() => openThread(t.agentId)} title={`Open ${t.title}${t.project ? ` in ${t.project}` : ""}`}>
            <AgentDot agent={agent} />
            <span className="chat-thread-title">{t.title}</span>
            {t.project && <span className="chat-thread-where">{t.project}</span>}
          </button>
        );
      })}
    </div>
  );
}
