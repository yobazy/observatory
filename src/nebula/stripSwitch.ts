// What picking a row in the strip's menus does (StripMenus.tsx, words and
// rules in stripMenus.ts): a mode sets the thread's project's level; a model
// or effort is typed into the thread as its CLI's own command once it's
// idle, or, for a CLI with none, set for its new threads in Settings ›
// Agents. A switch typed in is remembered until the thread stops, so the
// strip says it at once (nebula keeps what the thread started with).
import { useEffect, useSyncExternalStore } from "react";
import { cardFor, draftCard, PERMISSION_LABELS, type PermissionLevel } from "./cards";
import { readCardSources } from "./client";
import { KIND_LABEL } from "./harnesses";
import { setLevel } from "./machineLevelRunner";
import { modelsNow } from "./models";
import { versionOf } from "./modelCatalog";
import { enqueue, onTyped, unqueue } from "./queue";
import { findQuestion, readScreen, sendChoice, stillAsked } from "./screen";
import { writeSetting } from "./settings";
import { flash, getState } from "./store";
import { changeIn, goAhead, settingFor, switchAnswered, switchCommand, type Change, type Switched } from "./stripMenus";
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

// ---- once it's typed ----

const ASK_MS = 4_000;

/** Say yes to Claude Code's own "Switch model?", if it asks. A thread with no
 *  history yet switches without asking, so this looks for a few seconds. */
async function answerSwitch(agent: Agent, command: string) {
  const until = Date.now() + ASK_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 400));
    const a = getState().agents[agent.id] ?? agent;
    const screen = await readScreen(a).catch(() => null);
    if (!screen) return;
    const q = findQuestion(screen);
    const yes = goAhead(screen, q);
    const now = q && yes && (await stillAsked(a, q, yes));
    if (now) return sendChoice({ Agent: agent.id }, now);
    if (switchAnswered(screen, command)) return;
  }
}

onTyped(async (agent, text) => {
  const c = agent.kind === "claude" ? changeIn(text) : null;
  if (!c) return;
  // Said as the version it runs, as the log will.
  const machine = getState().machineOf[agent.id] ?? null;
  note(agent.id, c.what === "model" ? { ...c, value: versionOf(modelsNow("claude", machine), c.value) } : c);
  if (c.what === "model") await answerSwitch(agent, text).catch(() => {});
});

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
 *  the choice as the menu says it. One already waiting for the turn to end
 *  gives way to it; `back` is the one the thread is on, so that's all. */
export async function switchThread(agent: Agent, c: Change, label: string, back = false) {
  const command = switchCommand(agent.kind, c);
  if (!command) {
    const { key, value } = settingFor(agent.kind, c);
    await writeSetting(key, value);
    flash(`New ${KIND_LABEL[agent.kind]} threads start ${c.what === "model" ? "on" : "at"} ${label}`, 3000);
    return;
  }
  const s = getState();
  const now = s.agents[agent.id] ?? agent;
  for (const q of s.queue[agent.id] ?? []) if (!q.sending && changeIn(q.text)?.what === c.what) unqueue(agent.id, q.id);
  if (back) return flash(`${agent.name} stays on ${label}`, 2500);
  const what = c.what === "model" ? `to ${label}` : `to ${label} effort`;
  try {
    if ((await enqueue(now, command, { stay: true })) === "sent") flash(`Switched ${agent.name} ${what}`, 2500);
    else flash(now.status === "running" ? `${agent.name} switches ${what} when its turn ends` : `Switching ${agent.name} ${what}…`, 3500);
  } catch {
    flash(`Couldn't switch ${agent.name}`, 4000);
  }
}
