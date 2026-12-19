// What picking a row in the strip's menus does (StripMenus.tsx, words and
// rules in stripMenus.ts): a mode sets the thread's project's level; a model
// or effort is typed into the thread as its CLI's own command once it's
// idle, or, for a CLI with none, set for its new threads in Settings ›
// Agents. A switch typed in is remembered until the thread stops, so the
// strip says it at once (nebula keeps what the thread started with).
import { useEffect, useSyncExternalStore } from "react";
import { followUp } from "./actions";
import { cardFor, draftCard, PERMISSION_LABELS, type PermissionLevel } from "./cards";
import { readCardSources } from "./client";
import { KIND_LABEL } from "./harnesses";
import { setLevel } from "./machineLevelRunner";
import { enqueue, isIdle } from "./queue";
import { writeSetting } from "./settings";
import { flash, getState } from "./store";
import { settingFor, switchCommand, type Change, type Switched } from "./stripMenus";
import type { Agent, Project } from "./types";

// ---- switches typed in, by agent ----

let switched: Record<string, Switched> = {};
const listeners = new Set<() => void>();

function note(agentId: string, c: Change) {
  switched = { ...switched, [agentId]: { ...switched[agentId], [c.what]: c.value, at: Date.now() } };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** The switch typed into `agent`, while its CLI is the one that took it: a
 *  thread that stopped (reaped when idle, restarted) starts again on what
 *  nebula launches it with, so its switch is forgotten. */
export function useSwitched(agent: Pick<Agent, "id" | "alive">): Switched | undefined {
  const all = useSyncExternalStore(subscribe, () => switched);
  const stopped = !agent.alive && !!all[agent.id];
  useEffect(() => {
    if (!stopped) return;
    const { [agent.id]: _gone, ...rest } = switched;
    switched = rest;
    listeners.forEach((l) => l());
  }, [stopped, agent.id]);
  return agent.alive ? all[agent.id] : undefined;
}

// ---- picking ----

/** Set `project`'s level, as its page would, on the machine it's on. */
export async function setMode(project: Project, level: PermissionLevel) {
  const base = cardFor(project.id) ?? draftCard(await readCardSources(project.repo_path).catch(() => ({ files: [], isGitRepo: true })));
  if (!(await setLevel(project, level, base))) return;
  const machine = getState().machineOf[project.id];
  flash(`${project.name}${machine ? ` on ${machine}` : ""}: ${PERMISSION_LABELS[level]}`, 2500);
}

/** Switch `agent`'s model or effort: its CLI's command typed in now when
 *  it's idle with nothing queued ahead, else queued for when its turn ends;
 *  or nebula's launch setting, for a CLI with no command for it. `label` is
 *  the choice as the menu says it. */
export async function switchThread(agent: Agent, c: Change, label: string) {
  const command = switchCommand(agent.kind, c);
  if (!command) {
    const { key, value } = settingFor(agent.kind, c);
    await writeSetting(key, value);
    flash(`New ${KIND_LABEL[agent.kind]} threads start ${c.what === "model" ? "on" : "at"} ${label}`, 3000);
    return;
  }
  const s = getState();
  const now = s.agents[agent.id] ?? agent;
  const what = c.what === "model" ? `to ${label}` : `to ${label} effort`;
  try {
    if (isIdle(now) && !s.queue[agent.id]?.length && s.link.state === "connected") {
      await followUp(now, command, { select: false });
      note(agent.id, c);
      flash(`Switched ${agent.name} ${what}`, 2500);
    } else {
      await enqueue(now, command, { stay: true });
      flash(`${agent.name} switches ${what} when its turn ends`, 3500);
    }
  } catch {
    flash(`Couldn't switch ${agent.name}`, 4000);
  }
}
