// The assistant (S97): one Claude thread on the machine set as its home,
// kept by that machine's `observatory serve` (src-tauri/src/assistant/) in
// a folder of its own, `~/.local/share/observatory/assistant/`, and texted
// from the phone's Chat tab. This file is the pure part the phone and the
// root tests share: which thread is the assistant, the tasks its replies
// name ("Started fix-login in garden.", as its CLAUDE.md asks), the system
// rows for those tasks finishing or needing you, and each machine's
// projects and threads by state for its context file. Pure, so its tests
// run under Node.
import { withoutFences } from "./replyBlocks.ts";
import type { Agent, Project, Worktree } from "./types";
import type { ChatItem, ChatTask } from "./projectChat";
import { startedState } from "./leadActions.ts";
import type { Task } from "./taskStates";
import type { Waiting } from "./waiting";

/** The folder's end: any machine's assistant lives in one. */
const FOLDER = /\/observatory\/assistant\/?$/;

/** The assistant's project, by its folder. */
export const isAssistant = (project: Pick<Project, "repo_path"> | null | undefined) => !!project && FOLDER.test(project.repo_path ?? "");

export interface AssistantWorld {
  projects: Record<string, Project>;
  worktrees: Record<string, Worktree>;
  agents: Record<string, Agent>;
}

export interface AssistantAt {
  hostId: string;
  agent: Agent;
  project: Project;
}

/** The assistant's thread on one machine: a live Claude thread in its
 *  folder's project, nebula's orchestrator row and the one called
 *  Assistant first, then the newest. */
export function assistantIn(w: AssistantWorld): { agent: Agent; project: Project } | null {
  const project = Object.values(w.projects).find((p) => isAssistant(p));
  if (!project) return null;
  const best = Object.values(w.agents)
    .filter((a) => !a.archived && a.kind === "claude" && w.worktrees[a.worktree_id]?.project_id === project.id)
    .sort((a, b) => rank(b) - rank(a) || b.status_changed_at - a.status_changed_at)[0];
  return best ? { agent: best, project } : null;
}

const rank = (a: Agent) => (a.role === "orchestrator" ? 2 : 0) + (a.name === "Assistant" ? 1 : 0);

/** Which machine's assistant the Chat tab shows: the one whose serve has
 *  it on, else any that has one. */
export function findAssistant(machines: { hostId: string; world: AssistantWorld; on?: boolean }[]): AssistantAt | null {
  const found = machines.flatMap((m) => {
    const a = assistantIn(m.world);
    return a ? [{ hostId: m.hostId, on: !!m.on, ...a }] : [];
  });
  const pick = found.find((f) => f.on) ?? found[0];
  return pick ? { hostId: pick.hostId, agent: pick.agent, project: pick.project } : null;
}

/** Where the desktop looks for it: every machine's things in one world, with
 *  the machine each came from (none for this one's). */
export interface JoinedWorld extends AssistantWorld {
  machineOf: Record<string, string>;
}

/** Where the desktop finds the assistant (S158): answering, on a machine that
 *  can't be reached now, turned off, or nowhere yet (it may be starting). */
export type AssistantPlace =
  | { state: "on"; agent: Agent; machine: string | null }
  | { state: "away"; agent: Agent | null; machine: string }
  | { state: "off" | "none"; agent: null; machine: string | null };

export interface PlaceOptions {
  /** This machine's prefs turn it on or off here. */
  on?: boolean;
  /** The machine it lives on. This app may know it by another name ("pc" may
   *  be "linux" here), so any other machine that has one will do. */
  home?: string;
  up: (machine: string) => boolean;
  /** Every machine this app is paired with, as one that can't be reached
   *  has nothing in the world to know it by. */
  machines?: readonly string[];
}

/** While its machine can't be reached it's away, so a leftover one here never
 *  answers for it. */
export function assistantPlace(w: JoinedWorld, o: PlaceOptions): AssistantPlace {
  const at = (machine: string | null) => {
    const mine = <T>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).filter(([id]) => (w.machineOf[id] ?? null) === machine));
    return assistantIn({ projects: mine(w.projects), worktrees: mine(w.worktrees), agents: mine(w.agents) })?.agent ?? null;
  };
  const place = (machine: string | null): AssistantPlace => {
    const agent = at(machine);
    return agent ? { state: "on", agent, machine } : { state: "none", agent: null, machine };
  };
  if (o.on) return place(null);
  if (o.on === false && !o.home) return { state: "off", agent: null, machine: null };
  const isHome = (m: string) => m.toLowerCase() === o.home?.toLowerCase();
  const having = [...new Set(Object.entries(w.projects).flatMap(([id, p]) => (isAssistant(p) && w.machineOf[id] ? [w.machineOf[id]] : [])))];
  const named = [...having, ...(o.machines ?? [])].find(isHome);
  const others = named ? [named] : having;
  if (!others.length) {
    // On one this app knows by another name, and that isn't here to be seen.
    const unseen = o.home ? o.machines?.find((m) => !o.up(m)) : undefined;
    return unseen ? { state: "away", agent: null, machine: unseen } : place(null);
  }
  const up = others.filter(o.up);
  const found = up.map(place);
  const down = others.find((m) => !o.up(m));
  return found.find((p) => p.state === "on") ?? (down ? { state: "away", agent: at(down), machine: down } : found[0]);
}

/** The assistant the desktop can ask now, or null. */
export function desktopAssistant(w: JoinedWorld, o: PlaceOptions): { agent: Agent; machine: string | null } | null {
  const p = assistantPlace(w, o);
  return p.state === "on" ? { agent: p.agent, machine: p.machine } : null;
}

/** `ids` with the threads in the assistant's folder, which are its chat and
 *  not tasks. Turned off everywhere, a thread left over is one like any other. */
export function withAssistant(ids: Set<string>, s: Partial<AssistantWorld> & { prefs?: { assistantOn?: boolean; assistantHome?: string } }): Set<string> {
  if (!s.agents || !s.worktrees || !s.projects || (s.prefs?.assistantOn === false && !s.prefs.assistantHome)) return ids;
  const homes = new Set(Object.entries(s.projects).flatMap(([id, p]) => (isAssistant(p) ? [id] : [])));
  if (homes.size) for (const a of Object.values(s.agents)) if (homes.has(s.worktrees[a.worktree_id]?.project_id ?? "")) ids.add(a.id);
  return ids;
}

// ---- the tasks its replies name ----

/** `Started fix-login in garden.`, as its CLAUDE.md has it say. */
const STARTED = /^\s*(?:[-*•]\s+)?Started\s+`?([\w./-]+?)`?\s+in\s+`?([^`\n]+?)`?\s*\.?\s*$/;

/** The tasks a reply says it started, by branch and project. */
export function startedIn(text: string): { branch: string; project: string }[] {
  const out: { branch: string; project: string }[] = [];
  let fenced = false;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const m = line.match(STARTED);
    if (m && !out.some((o) => o.branch === m[1] && o.project === m[2])) out.push({ branch: m[1], project: m[2].trim() });
  }
  return out;
}

type FeedEntry = { n: number; kind: string; text: string; at: number };

/** A task it started, found in its machine's world. */
export interface StartedTask {
  task: ChatTask;
  /** Its thread, once there is one. */
  agent: Agent | null;
  projectName: string;
}

const norm = (s: string) => s.trim().toLowerCase();

/** Each task its replies name, under its reply: found by project (name or
 *  folder) and branch on the assistant's machine, its thread the newest in
 *  that checkout. One not there yet counts as starting for a while. */
export function assistantTasks(entries: readonly FeedEntry[], w: AssistantWorld, now: number): StartedTask[] {
  const out: StartedTask[] = [];
  const seen = new Set<string>();
  for (const e of [...entries].sort((a, b) => a.n - b.n)) {
    if (e.kind !== "claude") continue;
    for (const s of startedIn(e.text)) {
      const key = `${norm(s.project)}\n${s.branch}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const project = Object.values(w.projects).find((p) => norm(p.name) === norm(s.project) || p.repo_path.replace(/\/+$/, "") === s.project.replace(/\/+$/, ""));
      const tree = project && Object.values(w.worktrees).find((t) => t.project_id === project.id && t.branch === s.branch);
      const agent =
        (tree &&
          Object.values(w.agents)
            .filter((a) => a.worktree_id === tree.id)
            .sort((a, b) => Number(a.archived) - Number(b.archived) || b.status_changed_at - a.status_changed_at)[0]) ??
        null;
      const at = e.at * 1000;
      const { label } = startedState({ state: project ? "launched" : "failed", agentId: agent?.id, launchedAt: at }, agent ?? undefined, null, { loaded: true, now });
      const projectName = project?.name ?? s.project;
      out.push({
        task: {
          taskId: `${key}#${e.n}`,
          branch: `${s.branch} · ${projectName}`,
          at,
          n: e.n,
          replyAt: e.at,
          label,
          checks: null,
          ...(agent && !agent.archived ? { agentId: agent.id } : {}),
        },
        agent,
        projectName,
      });
    }
  }
  return out;
}

/** A compact row when a task it started finishes or needs you, at the
 *  time it did, opening the task. Only what happened after it started. */
export function systemRows(tasks: readonly StartedTask[]): ChatItem[] {
  const out: ChatItem[] = [];
  for (const t of tasks) {
    const a = t.agent;
    if (!a || a.archived || a.status_changed_at < t.task.at) continue;
    const word = a.status === "needs_feedback" ? "needs you" : a.status === "finished" ? "finished" : null;
    if (!word) continue;
    out.push({ kind: "event", key: `sys:${a.id}:${a.status}`, text: `${word === "finished" ? "✓" : "●"} ${a.name} ${word} · ${t.projectName}`, at: Math.floor(a.status_changed_at / 1000), thread: a.id });
  }
  return out.sort((x, y) => ("at" in x && "at" in y ? x.at - y.at : 0));
}

/** The chat's items with the system rows put in by time: each after the
 *  last item at or before it. */
export function withSystemRows(items: readonly ChatItem[], rows: readonly ChatItem[]): ChatItem[] {
  if (!rows.length) return [...items];
  const out: ChatItem[] = [];
  let r = 0;
  const atOf = (it: ChatItem) => ("at" in it ? it.at : it.kind === "task" ? it.task.at / 1000 : 0);
  for (const it of items) {
    while (r < rows.length && atOf(rows[r]) < atOf(it)) out.push(rows[r++]);
    out.push(it);
  }
  while (r < rows.length) out.push(rows[r++]);
  return out;
}

// ---- its context file, for the machines its serve can't see ----

export type ContextState = "waiting" | "ready" | "working" | "stopped" | "done";

export interface ContextThread {
  name: string;
  state: ContextState;
  branch: string | null;
  /** When it got there, ms. */
  since: number;
  /** What a waiting one asks, when its reply says. */
  asks?: string;
  /** A lead's line: its name is the same on every machine that has one. */
  lead?: true;
}

export interface ContextMachine {
  name: string;
  seenAt: number;
  projects: { name: string; path: string; threads: ContextThread[] }[];
}

/** The most sent of what a thread asks: the file shows its start. */
const ASKS_MAX = 300;

/** What a decision asks, on one line: its card's questions with their
 *  choices, else its Needs you note; "" when only its terminal says. */
export function askedOf(w: Pick<Waiting, "card" | "prompt">): string {
  if (w.prompt || !w.card) return "";
  const asks = w.card.asks.filter((a) => !a.superseded).map((a) => [a.text, a.options.map((o) => `${o.letter} ${o.label}`).join(" · ")].filter(Boolean).join(" "));
  const line = (asks.length ? asks.join("; ") : withoutFences(w.card.asksNote)).replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  return line.length > ASKS_MAX ? `${line.slice(0, ASKS_MAX - 1)}…` : line;
}

/** What a project's lead has open for you, for the context file. */
export interface LeadAsks {
  hostId: string;
  /** The project its thread is in: the top lead's is just where it was started. */
  projectId: string;
  top?: boolean;
  /** Since when (ms). */
  since: number;
  asks: string;
}

/** A lead's open questions as one line, as the serve writes its own leads'
 *  (assistant/desk.rs): each with its choices, what each does left out. */
export function leadAsksOf(questions: readonly { text: string; options: readonly { letter: string; label: string }[] }[]): string {
  const line = questions.map((q) => [q.text, q.options.map((o) => `${o.letter} ${o.label}`).join(" · ")].filter(Boolean).join(" ")).join("; ");
  return line.length > ASKS_MAX ? `${line.slice(0, ASKS_MAX - 1)}…` : line;
}

/** What a project's lead has open for you, for the context file. */
export interface LeadAsks {
  hostId: string;
  /** The project its thread is in: the top lead's is just where it was started. */
  projectId: string;
  top?: boolean;
  /** Since when (ms). */
  since: number;
  asks: string;
}

/** A lead's open questions as one line, as the serve writes its own leads'
 *  (assistant/desk.rs): each with its choices, what each does left out. */
export function leadAsksOf(questions: readonly { text: string; options: readonly { letter: string; label: string }[] }[]): string {
  const line = questions.map((q) => [q.text, q.options.map((o) => `${o.letter} ${o.label}`).join(" · ")].filter(Boolean).join(" ")).join("; ");
  return line.length > ASKS_MAX ? `${line.slice(0, ASKS_MAX - 1)}…` : line;
}

/** A task's state in the context file's words: waiting on you is what
 *  Decisions lists or a prompt; finished unread is ready; archived isn't
 *  listed. */
export function contextState(t: Pick<Task, "state" | "why">): ContextState | null {
  if (t.why === "archived") return null;
  if (t.state === "ready") return t.why === "unread" ? "ready" : "waiting";
  return t.state === "resolved" ? "done" : t.state;
}

/** Each machine but the assistant's own, its projects and their tasks by
 *  state, for `assistant_note_machines`. `asks`: what each decision asks
 *  (askedOf()), by threadKey. `leads`: the leads with something open, each
 *  a line of its project's ("garden's lead"), as they aren't tasks. */
export function contextMachines(
  machines: { hostId: string; name: string; world: AssistantWorld }[],
  tasks: readonly Task[],
  home: string,
  now: number,
  asks: ReadonlyMap<string, string> = new Map(),
  leads: readonly LeadAsks[] = [],
): ContextMachine[] {
  return machines
    .filter((m) => m.hostId !== home)
    .map((m) => ({
      name: m.name,
      seenAt: now,
      projects: Object.values(m.world.projects)
        .filter((p) => !isAssistant(p))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => ({
          name: p.name,
          path: p.repo_path,
          threads: [
            ...leads.filter((l) => l.hostId === m.hostId && l.projectId === p.id).map((l) => ({ name: l.top ? "All projects lead" : `${p.name}'s lead`, state: "waiting" as const, branch: null, since: l.since, lead: true as const, ...(l.asks ? { asks: l.asks } : {}) })),
            ...tasks
              .filter((t) => t.hostId === m.hostId && t.project?.id === p.id)
              .flatMap((t) => {
                const state = contextState(t);
                if (!state) return [];
                const ask = state === "waiting" ? asks.get(t.key) : undefined;
                return [{ name: t.agent.name, state, branch: t.worktree && !t.worktree.is_main ? t.worktree.branch : null, since: t.since, ...(ask ? { asks: ask } : {}) }];
              }),
          ],
        })),
    }));
}
