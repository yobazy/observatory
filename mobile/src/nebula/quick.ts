// Quick commands on the phone (S67): the desktop's list (desktop prefs,
// quickCommands.ts shared), for this thread's project and every project,
// sent the way the desktop routes them (quickRoute) from the Read view.
import type { Agent } from "@shared/nebula/types";
import { quickCommands, quickFor, quickRoute, type QuickCommand } from "@shared/nebula/quickCommands";
import { errText, sendInput } from "./client";
import { reply } from "./screen";
import { draftOf, setDraft } from "./drafts";
import { getApp } from "./store";
import { toast } from "./toast";
import { withHeard } from "@/lib/dictation";

export function quickList(agent: Agent): QuickCommand[] {
  const s = getApp();
  const wt = s.world.worktrees[agent.worktree_id];
  const repo = wt ? (s.world.projects[wt.project_id]?.repo_path ?? null) : null;
  const { project, every } = quickFor(quickCommands({ quickCommands: s.prefs.quickCommands as QuickCommand[] | undefined }), repo, "agent");
  return [...project, ...every];
}

export async function runQuick(cmd: QuickCommand, agent: Agent) {
  const route = quickRoute(cmd, { session: "agent", reading: true, alive: agent.alive, waiting: agent.status === "needs_feedback", canRead: true });
  try {
    if (route.to === "none") return toast(route.why);
    if (route.to === "draft") {
      setDraft(agent.id, withHeard(draftOf(agent.id), cmd.text));
      return toast(`“${cmd.name}” is in the reply box`);
    }
    if (route.to === "type") {
      await sendInput({ Agent: agent.id }, cmd.text);
      if (route.enter) await sendInput({ Agent: agent.id }, "\r");
      return toast(`Typed “${cmd.name}”`);
    }
    // A prompt. The desktop's queue holds it until a waiting thread is
    // answered; the phone has none, so it waits for you instead.
    if (agent.status === "needs_feedback") return toast(`${agent.name} is waiting on you: answer it first.`);
    await reply(agent, cmd.text);
    toast(`Sent “${cmd.name}” to ${agent.name}`);
  } catch (e) {
    toast(errText(e));
  }
}
