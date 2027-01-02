// What picking a row in the strip's menus does (StripMenus.tsx, words and
// rules in stripMenus.ts): a mode sets the thread's project's level; a model
// or effort is typed into the thread as its CLI's own command once it's
// idle (Claude Code, Codex), or, for a CLI with none, set for its new threads
// in Settings › Agents. A switch typed in is remembered until the thread stops, so the
// strip says it at once (nebula keeps what the thread started with).
import { useEffect, useSyncExternalStore } from "react";
import { cardFor, draftCard, PERMISSION_LABELS, type PermissionLevel } from "./cards";
import { readCardSources } from "./client";
import { KIND_LABEL } from "./harnesses";
import { setLevel } from "./machineLevelRunner";
import type { TContext } from "./contextGauge";
import { modelsNow, useModels } from "./models";
import { currentModel, effortOn, fitEffort, versionOf, type ModelOption } from "./modelCatalog";
import { enqueue, onTyped, unqueue, type Queued } from "./queue";
import { findQuestion, readScreen, sendChoice, stillAsked } from "./screen";
import { writeSetting } from "./settings";
import { flash, getState, useAppState } from "./store";
import { afterSwitch, changeIn, codexAnswer, goAhead, settingFor, switchAnswered, switchCommand, switchPlan, waitingSwitch, type Change, type Switched } from "./stripMenus";
import type { Agent, Project } from "./types";

// ---- switches typed in, by agent ----

let switched: Record<string, Switched> = {};
const listeners = new Set<() => void>();

function note(agentId: string, c: Change) {
  switched = { ...switched, [agentId]: { ...switched[agentId], [c.what]: c.value, ...(c.effort ? { effort: c.effort } : {}), at: Date.now() } };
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

/** What `agent` runs on as far as the app knows: a switch typed in, else its
 *  log's newest request, else what nebula started it with. `effort` is the
 *  level it's at, and `asked` null when that's only its model's default.
 *  `open` asks the CLI for its models again. */
export function useRunsOn(agent: Agent, context: TContext | undefined, open = false): { model: string | null; ran: string | null; effort: string | null; asked: string | null; offered: ModelOption[] } {
  const state = useAppState();
  const offered = useModels(agent.kind, state.machineOf[agent.id] ?? null, open);
  return runsOn(agent, context, offered, useSwitched(agent));
}

function runsOn(agent: Agent, context: TContext | undefined, offered: ModelOption[], last: Switched | undefined) {
  const now = afterSwitch(
    { model: agent.model, effort: agent.effort, ran: context?.model ?? null, ranAt: context?.at ?? null, ranEffort: context?.effort },
    last,
  );
  return { ...now, effort: effortOn(offered, now), asked: now.effort === "default" ? null : now.effort, offered };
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

/** Why Codex didn't take the last switch typed into a thread. */
const refused = new Map<string, string>();

/** Wait for Codex to say it switched, and note it only then: an older one, or
 *  a model it no longer has, leaves the thread as it was. */
async function heardCodex(agent: Agent, c: Change) {
  const until = Date.now() + ASK_MS;
  let said: ReturnType<typeof codexAnswer> = null;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 400));
    const screen = await readScreen(getState().agents[agent.id] ?? agent, undefined, { whole: true }).catch(() => null);
    said = screen && codexAnswer(screen, c);
    // A model with no level asked for runs at its own.
    if (said?.ok) return note(agent.id, c.what === "model" ? { ...c, effort: c.effort ?? "default" } : c);
  }
  const why = said?.why || "Codex didn't say it switched. Look in its terminal.";
  refused.set(agent.id, why);
  flash(`${agent.name} didn't switch: ${why}`, 6000);
}

onTyped(async (agent, text) => {
  refused.delete(agent.id);
  const c = changeIn(text);
  if (!c || switchCommand(agent.kind, c) !== text) return;
  if (agent.kind === "codex") return heardCodex(agent, c);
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

/** The warning and the command use the same plan. A return to the live
 *  model may cancel a switch, or need a new one after a queued message. */
export function planChoice(kind: Agent["kind"], choice: Change, now: ReturnType<typeof runsOn>, queue: readonly Pick<Queued, "id" | "text" | "sending" | "editing">[]) {
  const model = currentModel(now.offered, now.ran, now.model);
  const back = choice.value === (choice.what === "model" ? model?.id : now.effort);
  // Codex drops the effort with the model unless it's told it again.
  const effort = kind === "codex" && choice.what === "model"
    ? fitEffort(now.offered.find((m) => m.id === choice.value)?.efforts ?? [], waitingSwitch(queue).effort ?? now.asked)
    : null;
  const change = effort ? { ...choice, effort } : choice;
  return { change, ...switchPlan(queue, change, back) };
}

/** Resolve the pick when its turn comes. A preceding effort pick may
 *  have reached the queue or the running CLI since the menu was drawn. */
export async function switchThread(agent: Agent, choice: Change, label: string, context?: TContext) {
  const s = getState();
  const now = s.agents[agent.id] ?? agent;
  const offered = modelsNow(now.kind, s.machineOf[now.id] ?? null);
  const live = runsOn(now, context, offered, now.alive ? switched[now.id] : undefined);
  const plan = planChoice(now.kind, choice, live, s.queue[now.id] ?? []);
  const c = plan.change;
  const command = switchCommand(agent.kind, c);
  if (!command) {
    const { key, value } = settingFor(agent.kind, c);
    await writeSetting(key, value);
    flash(`New ${KIND_LABEL[agent.kind]} threads start ${c.what === "model" ? "on" : "at"} ${label}`, 3000);
    return;
  }
  for (const id of plan.replace) unqueue(agent.id, id);
  if (plan.stays) return flash(`${agent.name} stays on ${label}`, 2500);
  const what = c.what === "model" ? `to ${label}` : `to ${label} effort`;
  try {
    const how = await enqueue(now, command, { stay: true });
    if (refused.has(agent.id) && how === "sent") return;
    if (how === "sent") flash(`Switched ${agent.name} ${what}`, 2500);
    else flash(now.status === "running" ? `${agent.name} switches ${what} when its turn ends` : `Switching ${agent.name} ${what}…`, 3500);
  } catch {
    flash(`Couldn't switch ${agent.name}`, 4000);
  }
}
