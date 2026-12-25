// Quick commands on the phone (S67): the desktop's list (desktop prefs,
// quickCommands.ts shared), for this thread's project and every project,
// sent the way the desktop routes them (quickRoute) from the Read view.
import type { Agent } from "@shared/nebula/types";
import { quickCommands, quickFor, quickRoute, type QuickCommand } from "@shared/nebula/quickCommands";
import { conn, errText } from "./client";
import { heldError } from "@shared/nebula/limitGate";
import { limitBlocks } from "./limitMenu";
import { enqueue } from "./outbox";
import { draftKey, draftOf, setDraft } from "./drafts";
import { getApp, liveOf } from "./store";
import { toast } from "./toast";
import { withHeard } from "@/lib/dictation";

export function quickList(hostId: string, agent: Agent): QuickCommand[] {
  const { world, prefs } = liveOf(getApp(), hostId);
  const wt = world.worktrees[agent.worktree_id];
  const repo = wt ? (world.projects[wt.project_id]?.repo_path ?? null) : null;
  const { project, every } = quickFor(quickCommands({ quickCommands: prefs.quickCommands as QuickCommand[] | undefined }), repo, "agent");
  return [...project, ...every];
}

export async function runQuick(hostId: string, cmd: QuickCommand, agent: Agent) {
  const key = draftKey(hostId, agent.id);
  const route = quickRoute(cmd, { session: "agent", reading: true, alive: agent.alive, waiting: agent.status === "needs_feedback", canRead: true });
  try {
    if (route.to === "none") return toast(route.why);
    if (route.to === "draft") {
      setDraft(key, withHeard(draftOf(key), cmd.text));
      return toast(`“${cmd.name}” is in the reply box`);
    }
    if (route.to === "type") {
      // Nothing is typed under a usage limit's menu: it would pick from it.
      const why = await limitBlocks(hostId, agent);
      if (why) return toast(heldError(agent.name, why));
      await conn(hostId).sendInput({ Agent: agent.id }, cmd.text);
      if (route.enter && (await limitBlocks(hostId, agent, true))) return toast(`${agent.name} reached its usage limit as this was typed. It wasn't sent`);
      if (route.enter) await conn(hostId).sendInput({ Agent: agent.id }, "\r");
      return toast(`Typed “${cmd.name}”`);
    }
    // A prompt. The desktop's queue holds it until a waiting thread is
    // answered; the phone has none, so it waits for you instead.
    if (agent.status === "needs_feedback") return toast(`${agent.name} is waiting on you: answer it first.`);
    // S84: through the outbox, shown in the thread at once.
    enqueue(hostId, agent, cmd.text, { policy: "now", via: "quick", findPlace: true });
  } catch (e) {
    toast(errText(e));
  }
}
