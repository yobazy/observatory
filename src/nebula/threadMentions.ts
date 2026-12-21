// The threads a reply from the assistant or a lead talks about, so the chat
// can show each as a chip that opens it. The words: a thread's id (a lead's
// NUDGE and ARCHIVE lines name one, though the chat hides them), its title or
// its branch, matched against the threads each machine has. A name that fits
// no thread, or more than one that the chat's project or the line's doesn't
// settle, isn't a chip. Then what the turn did: the threads its `nebula
// orchestrator spawn/send` commands acted on, by project and branch or by
// name, which the words may not say. Pure, so its tests run under Node.
import type { Agent, AgentStatus, Project, Worktree } from "./types";

export interface MentionWorld {
  projects: Record<string, Project>;
  worktrees: Record<string, Worktree>;
  agents: Record<string, Agent>;
}

export interface MentionMachine {
  hostId: string;
  name?: string;
  world: MentionWorld;
}

/** A thread a reply names, as its chip shows it. */
export interface ThreadMention {
  hostId: string;
  agentId: string;
  title: string;
  project: string;
  status: AgentStatus;
  /** Its machine's name, when it isn't the chat's. */
  machine: string | null;
}

type Said = { n: number; kind: string; text: string; steps?: readonly { tool: string; target: string }[] };

export interface MentionOptions {
  /** The machine the chat's thread runs on: its commands act there. */
  here: string;
  /** Threads never shown: the chat's own. */
  skip?: readonly string[];
  /** The chat's project (a lead's), which settles a name two projects share. */
  projectId?: string | null;
  /** Threads already under the reply (its task cards). */
  shown?: readonly string[];
}

/** The commands the turn behind reply `n` ran: its steps since what you said. */
export function turnCommands(entries: readonly Said[], n: number): string[] {
  const sorted = [...entries].sort((a, b) => a.n - b.n);
  const at = sorted.findIndex((e) => e.n === n);
  const out: string[] = [];
  for (let i = at - 1; i >= 0 && sorted[i].kind !== "you"; i--)
    for (const s of [...(sorted[i].steps ?? [])].reverse()) if (s.tool === "Bash") out.unshift(s.target);
  return out;
}

/** What `nebula orchestrator` commands name: a thread (send, read, review)
 *  or a new one by project and branch (spawn). */
export function commandRefs(commands: readonly string[]): { threads: string[]; spawned: { project: string; branch: string }[] } {
  const threads: string[] = [];
  const spawned: { project: string; branch: string }[] = [];
  for (const command of commands)
    for (const m of command.matchAll(/\bnebula\s+orchestrator\s+(spawn|send|review)\s+([^\n;&|]*)/g)) {
      const words = shellWords(m[2]);
      if (m[1] === "spawn") {
        const flag = (f: string) => {
          const i = words.findIndex((w) => w === f || w.startsWith(`${f}=`));
          return i < 0 ? undefined : words[i].includes("=") ? words[i].slice(f.length + 1) : words[i + 1];
        };
        const project = flag("--project");
        const branch = flag("--worktree");
        if (project && branch) spawned.push({ project, branch });
      } else if (words[0] && !words[0].startsWith("-")) threads.push(words[0]);
    }
  return { threads, spawned };
}

/** Words as a shell splits them, quotes taken off; enough for flags and names. */
function shellWords(s: string): string[] {
  return [...s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

type Cand = { hostId: string; agent: Agent; project: Project | undefined; tree: Worktree | undefined };

/** A title or branch only counts when it can't be an everyday word: two
 *  words or more, or a hyphen, slash, underscore or digit in it. */
const distinctive = (s: string) => s.length >= 3 && /[\s\-_/\d]/.test(s.trim());

const BEFORE = /[\w./-]/;
const AFTER = /[\w/-]/;

/** Where `key` (lower case) stands on its own in `text` (lower case). */
function spots(text: string, key: string): number[] {
  const out: number[] = [];
  for (let i = text.indexOf(key); i >= 0; i = text.indexOf(key, i + 1)) {
    const before = text[i - 1];
    const after = text[i + key.length];
    const dot = after === "." && /[\w]/.test(text[i + key.length + 1] ?? "");
    if ((before === undefined || !BEFORE.test(before)) && (after === undefined || (!AFTER.test(after) && (after !== "." || !dot)))) out.push(i);
  }
  return out;
}

/** Text with its fenced code blanked out, so offsets stay the same. */
function unfenced(text: string): string {
  let fenced = false;
  return text
    .split("\n")
    .map((line) => {
      const fence = /^\s*(```|~~~)/.test(line);
      if (fence) fenced = !fenced;
      return fence || fenced ? " ".repeat(line.length) : line;
    })
    .join("\n");
}

/** The threads reply `n` talks about, in the order it names them, then any
 *  its commands acted on that it didn't name. */
export function replyThreads(entries: readonly Said[], n: number, machines: readonly MentionMachine[], o: MentionOptions): ThreadMention[] {
  const reply = entries.find((e) => e.n === n);
  if (!reply) return [];
  const skip = new Set(o.skip ?? []);
  const cands: Cand[] = machines.flatMap((m) =>
    Object.values(m.world.agents)
      .filter((a) => !a.archived && !skip.has(a.id))
      .map((a) => {
        const tree = m.world.worktrees[a.worktree_id];
        return { hostId: m.hostId, agent: a, tree, project: tree && m.world.projects[tree.project_id] };
      }),
  );
  const keyOf = (c: Cand) => `${c.hostId}\n${c.agent.id}`;
  const norm = (s: string) => s.trim().toLowerCase();

  // What the turn's commands acted on: shown whether or not it names them.
  const { threads, spawned } = commandRefs(turnCommands(entries, n));
  const acted = new Set<string>();
  const local = cands.filter((c) => c.hostId === o.here);
  for (const t of threads) {
    const fit = local.filter((c) => c.agent.id === t || norm(c.agent.name) === norm(t));
    if (fit.length === 1) acted.add(keyOf(fit[0]));
  }
  for (const s of spawned) {
    const fit = local
      .filter((c) => c.tree?.branch === s.branch && c.project && (norm(c.project.name) === norm(s.project) || c.project.repo_path.replace(/\/+$/, "") === s.project.replace(/\/+$/, "")))
      .sort((a, b) => b.agent.status_changed_at - a.agent.status_changed_at)[0];
    if (fit) acted.add(keyOf(fit));
  }
  // Every way to name a thread, and who it fits: a title as it's written
  // (so "the weekly invoice job" in passing isn't "Weekly Invoice Job"), an
  // id or a branch in any case.
  const titles = new Map<string, Cand[]>();
  const words = new Map<string, Cand[]>();
  const add = (map: Map<string, Cand[]>, key: string, c: Cand) => {
    const list = map.get(key) ?? [];
    if (!list.includes(c)) map.set(key, [...list, c]);
  };
  for (const c of cands) {
    add(words, norm(c.agent.id), c);
    if (distinctive(c.agent.name)) add(titles, c.agent.name.trim(), c);
    if (c.tree && !c.tree.is_main && distinctive(c.tree.branch)) add(words, norm(c.tree.branch), c);
  }

  // The longest name wins where two overlap: "fix-login-redirect" over
  // "fix-login". A title and a branch said in the same place fit both.
  const said = unfenced(reply.text);
  const lower = said.toLowerCase();
  const spans = new Map<string, { at: number; end: number; fits: Cand[] }>();
  const look = (map: Map<string, Cand[]>, text: string) => {
    for (const [key, fits] of map)
      for (const at of spots(text, key)) {
        const id = `${at}:${key.length}`;
        const span = spans.get(id) ?? { at, end: at + key.length, fits: [] };
        span.fits = [...new Set([...span.fits, ...fits])];
        spans.set(id, span);
      }
  };
  look(titles, said);
  look(words, lower);
  const found = [...spans.values()].sort((a, b) => a.at - b.at || b.end - a.end);
  const lineOf = (at: number) => lower.slice(lower.lastIndexOf("\n", at) + 1, (lower.indexOf("\n", at) + 1 || lower.length + 1) - 1);
  const picked: Cand[] = [];
  let upTo = -1;
  for (const f of found) {
    if (f.at < upTo) continue;
    upTo = f.end;
    const one = settle(f.fits, [
      (c) => !!o.projectId && c.tree?.project_id === o.projectId && c.hostId === o.here,
      (c) => !!c.project && spots(lineOf(f.at), norm(c.project.name)).length > 0,
    ]);
    if (one && !picked.includes(one)) picked.push(one);
  }
  // What its commands acted on, though it didn't say the name.
  for (const c of cands) if (acted.has(keyOf(c)) && !picked.includes(c)) picked.push(c);

  const shown = new Set(o.shown ?? []);
  const machineName = new Map(machines.map((m) => [m.hostId, m.name ?? null]));
  return picked
    .filter((c) => !shown.has(c.agent.id))
    .map((c) => ({
      hostId: c.hostId,
      agentId: c.agent.id,
      title: c.agent.name,
      project: c.project?.name ?? "",
      status: c.agent.status,
      machine: c.hostId === o.here ? null : (machineName.get(c.hostId) ?? null),
    }));
}

/** The one candidate left: each test in turn narrows the list while it
 *  leaves at least one; none, or more than one at the end, is no answer. */
function settle(list: Cand[], tests: ((c: Cand) => boolean)[]): Cand | null {
  let left = list;
  for (const t of tests) {
    if (left.length === 1) break;
    const kept = left.filter(t);
    if (kept.length) left = kept;
  }
  return left.length === 1 ? left[0] : null;
}
