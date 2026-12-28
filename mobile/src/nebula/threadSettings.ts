// A thread's settings from the phone (S95): rename it, its care, don't
// compact, don't auto-continue, restart, archive and unarchive. Each shows
// at once (the thread's name in its header, its switches) and goes back
// with a toast saying why if the machine refuses; Archive comes with Undo.
// Free of React Native's views, so the tests drive it through the real
// connections.
import { useSyncExternalStore } from "react";
import type { Agent } from "@shared/nebula/types";
import { conn } from "./conns";
import { errText } from "./hostClient";
import { liveOf, getApp, setLive } from "./store";
import { setThreadHealth } from "./health";
import { toast } from "./toast";

/** Change one thread in a machine's world as the phone shows it, until the
 *  daemon's own word on it comes. Returns how to put it back. */
function patchAgent(hostId: string, id: string, patch: Partial<Agent>): () => void {
  const world = liveOf(getApp(), hostId).world;
  const was = world.agents[id];
  if (!was) return () => {};
  const shown = { ...was, ...patch };
  setLive(hostId, { world: { ...world, agents: { ...world.agents, [id]: shown } } });
  return () => {
    const now = liveOf(getApp(), hostId).world;
    // Only if nothing newer came meanwhile.
    if (now.agents[id] !== shown) return;
    setLive(hostId, { world: { ...now, agents: { ...now.agents, [id]: was } } });
  };
}

async function optimistic(hostId: string, id: string, patch: Partial<Agent>, send: () => Promise<unknown>, refused: string): Promise<boolean> {
  const back = patchAgent(hostId, id, patch);
  try {
    await send();
    return true;
  } catch (e) {
    back();
    toast(`${refused}: ${errText(e)}`, 5_000);
    return false;
  }
}

/** Rename it (RenameAgent); its header shows the new name at once. */
export async function renameThread(hostId: string, agent: Agent, name: string): Promise<void> {
  const to = name.trim();
  if (!to || to === agent.name) return;
  const from = agent.name;
  const ok = await optimistic(hostId, agent.id, { name: to }, () => conn(hostId).request("RenameAgent", { id: agent.id, name: to }), `Couldn't rename ${from}`);
  if (ok)
    toast(`Renamed to ${to}`, 4_000, true, {
      label: "Undo",
      run: () => void optimistic(hostId, agent.id, { name: from }, () => conn(hostId).request("RenameAgent", { id: agent.id, name: from }), `Couldn't rename ${to}`),
    });
}

/** You've read it (MarkAgentSeen), without opening it. */
export const markRead = (hostId: string, agent: Agent) =>
  optimistic(hostId, agent.id, { unseen: false }, () => conn(hostId).request("MarkAgentSeen", { id: agent.id }), `Couldn't mark ${agent.name} read`);

/** Archive it, with Undo (UnarchiveAgent). `whole`: every thread of the piece of work it stands for (S161), put away
 *  together and brought back together. */
export async function archiveThread(hostId: string, agent: Agent, whole: Agent[] = [agent]): Promise<boolean> {
  const all = whole.some((t) => t.id === agent.id) ? whole : [agent];
  const done = await Promise.all(all.map((t) => optimistic(hostId, t.id, { archived: true }, () => conn(hostId).request("ArchiveAgent", { id: t.id }), `Couldn't archive ${t.name}`)));
  const ok = done.every(Boolean);
  if (ok) toast(`Archived ${agent.name}${all.length > 1 ? " and its review" : ""}`, 4_000, true, { label: "Undo", run: () => all.forEach((t) => void unarchiveThread(hostId, t)) });
  return ok;
}

export async function unarchiveThread(hostId: string, agent: Agent): Promise<void> {
  const ok = await optimistic(hostId, agent.id, { archived: false }, () => conn(hostId).request("UnarchiveAgent", { id: agent.id }), `Couldn't unarchive ${agent.name}`);
  if (ok) toast(`Unarchived ${agent.name}`, 2_400, true);
}

export async function restartThread(hostId: string, agent: Agent): Promise<void> {
  try {
    await conn(hostId).request("RestartAgent", { id: agent.id });
    toast(`Restarted ${agent.name}`, 2_400, true);
  } catch (e) {
    toast(`Couldn't restart ${agent.name}: ${errText(e)}`, 5_000);
  }
}

/** Don't compact it while idle, or don't auto-continue it (`set_thread_health`). */
export async function setThreadFlag(hostId: string, agent: Agent, flag: "noCompact" | "noContinue", on: boolean): Promise<void> {
  try {
    await setThreadHealth(hostId, agent.id, { [flag]: on });
  } catch (e) {
    toast(`${agent.name} didn't change: ${errText(e)}`, 5_000);
  }
}

// Which thread's settings sheet is open: one at a time, over any screen
// (ThreadSettings.tsx, mounted once in the app's frame), from a thread's ⋯
// or a long press on its row.
let shown: { hostId: string; agentId: string } | null = null;
const subs = new Set<() => void>();

export function openThreadSettings(hostId: string, agentId: string | null) {
  shown = agentId ? { hostId, agentId } : null;
  subs.forEach((f) => f());
}

export const useThreadSettingsOpen = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => shown,
  );
