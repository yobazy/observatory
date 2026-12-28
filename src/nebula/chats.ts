// Chats: a place for talk that belongs to no project, a brain dump or a
// question. Each is a thread like any other, in a folder of its own
// (`~/.local/share/observatory/chats`), so it reads, sleeps and resumes as
// they do. The folder is a project to nebula, and not one in the app's lists:
// its threads are under the rail's Chats (ChatsList.tsx) and on Home. Pure, so
// its tests run under Node.
import { withoutAddedLine } from "./addedLines.ts";
import type { Agent, Project, Worktree } from "./types";

/** The folder's end, on any machine. */
const FOLDER = /\/observatory\/chats\/?$/;

/** Where it is under a machine's home folder. */
export const chatsFolder = (home: string) => `${home.replace(/\/+$/, "")}/.local/share/observatory/chats`;

/** Whether a project is the chats' folder. */
export const isChats = (project: Pick<Project, "repo_path"> | null | undefined) => !!project && FOLDER.test(project.repo_path ?? "");

interface World {
  projects: Record<string, Project>;
  worktrees: Record<string, Worktree>;
  agents: Record<string, Agent>;
}

/** When you last said something in it, or it was made. */
export const chattedAt = (a: Pick<Agent, "recent_prompts" | "status_changed_at">) => a.recent_prompts[a.recent_prompts.length - 1]?.submitted_at || a.status_changed_at;

/** Every chat on every machine, the last one you spoke in first. */
export function chatsIn(w: World): Agent[] {
  const homes = new Set(Object.values(w.projects).filter(isChats).map((p) => p.id));
  if (!homes.size) return [];
  return Object.values(w.agents)
    .filter((a) => !a.archived && homes.has(w.worktrees[a.worktree_id]?.project_id))
    .sort((a, b) => chattedAt(b) - chattedAt(a) || a.id.localeCompare(b.id));
}

export type ChatDay = "Today" | "Yesterday" | "Last 7 days" | "Earlier";

/** The chats under the day you last spoke in each, in the order they came. */
export function byDay(chats: readonly Agent[], now: number): { day: ChatDay; chats: Agent[] }[] {
  // By the calendar, so a day the clocks change on is still one day.
  const start = (back: number) => {
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
  };
  const since: [ChatDay, number][] = [["Today", start(0)], ["Yesterday", start(1)], ["Last 7 days", start(6)], ["Earlier", -Infinity]];
  const out = new Map<ChatDay, Agent[]>();
  for (const c of chats) {
    const day = since.find(([, from]) => chattedAt(c) >= from)![0];
    out.set(day, [...(out.get(day) ?? []), c]);
  }
  return [...out].map(([day, list]) => ({ day, chats: list }));
}

/** The chats marked active (prefs.activeThreads), newest mark first. */
export const activeChats = (chats: readonly Agent[], marks: Record<string, number> = {}): Agent[] =>
  chats.filter((c) => marks[c.id] !== undefined).sort((a, b) => marks[b.id] - marks[a.id]);

/** The last thing you said in it. */
export const lastSaid = (a: Pick<Agent, "recent_prompts">) => withoutAddedLine(a.recent_prompts[a.recent_prompts.length - 1]?.text ?? "");

/** The chats whose name or last prompts have every word of `query`. */
export function findChats(chats: readonly Agent[], query: string): Agent[] {
  const want = query.toLowerCase().split(/\s+/).filter(Boolean);
  return chats.filter((c) => {
    const said = [c.name, ...c.recent_prompts.map((p) => withoutAddedLine(p.text))].join(" ").toLowerCase();
    return want.every((w) => said.includes(w));
  });
}
