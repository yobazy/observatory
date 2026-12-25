// Home on the Mac (S172, components/Home.tsx): what it knows of each project
// to match a task with, the words in its box, and the tasks it has sent
// (homeOut.ts), which go on starting when you leave the page.
import { useSyncExternalStore } from "react";
import { withoutAddedLine } from "./addedLines";
import type { ProjectCard } from "./cards";
import { HOLD_MS, HomeOut, putBack, readKept, type Out } from "./homeOut";
import type { HomeProject } from "./homeRoute";
import { flash } from "./notices";
import { openWhenThere, startIn, type StartWith } from "./quickEntryBridge";
import { repoKey } from "./remote";
import { getState, listedProject, setState, sortedProjects, type State } from "./store";
import { rememberUsed } from "./taskDefaults";
import type { ThreadIndex } from "./threadIndex";
import { lastPromptedAt } from "./threadOrder";
import { openThread } from "./miniBoardBridge";
import { chooseMode, getDesk } from "./home/desk";

/** How a task from Home starts. */
export interface HomeHow {
  projectId: string;
  /** What the thread is told: the words, without "in storefront," first. */
  text: string;
  how: StartWith;
  /** What was picked by hand, for the project's next task, and what Settings had. */
  used: { kind?: string; fresh?: boolean };
  defaults: { kind: string; fresh: boolean };
}

/** Prompts read per thread, the newest: what it's been on. */
const PROMPTS = 4;
/** Each project as last worked out: the same one again while nothing it's
 *  matched by has changed, so its words are read once (homeRoute.ts). */
const last = new Map<string, HomeProject>();
const same = (a: HomeProject, b: HomeProject) => a.at === b.at && a.name === b.name && a.about === b.about && a.threads.length === b.threads.length && a.threads.every((t, i) => t === b.threads[i]);

/** The listed projects, with what each is for and what its threads have
 *  been on: their names and prompts, and what the thread index says. A project on two machines is one, with both machines' threads. */
export function homeProjects(s: State, cards: Record<string, ProjectCard>, index: ThreadIndex): HomeProject[] {
  const threads = new Map<string, { said: string[]; at: number }>();
  const add = (project: string, words: string, at: number) => {
    const id = listedProject(s, project);
    const got = threads.get(id) ?? { said: [], at: 0 };
    got.said.push(words);
    got.at = Math.max(got.at, at);
    threads.set(id, got);
  };
  const known = (id: string) => (index[id] ? `${index[id].summary} ${index[id].tags.join(" ")}` : "");
  for (const a of Object.values(s.agents)) {
    const project = s.worktrees[a.worktree_id]?.project_id;
    if (project) add(project, [a.name, known(a.id), ...a.recent_prompts.slice(-PROMPTS).map((p) => withoutAddedLine(p.text).slice(0, 200))].join(" "), lastPromptedAt(a));
  }
  for (const [id, e] of Object.entries(index)) if (!s.agents[id]) add(e.projectId, `${e.title} ${known(id)}`, e.at);
  return sortedProjects(s).map((p) => {
    const c = cards[p.id];
    const t = threads.get(p.id);
    const now = { id: p.id, name: p.name, about: c ? [c.description, ...c.skills, ...c.taskKinds].join(" ") : "", threads: t?.said ?? [], at: t?.at ?? 0 };
    const was = last.get(p.id);
    if (was && same(was, now)) return was;
    last.set(p.id, now);
    return now;
  });
}

// ---- the box's words ----

const KEY = "observatory.home";
let draft = "";
let waiting: string[] = [];
try {
  draft = readKept(localStorage.getItem(KEY));
} catch {
  // Nothing kept.
}
const subs = new Set<() => void>();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ draft, waiting }));
  } catch {
    // Kept while the app runs.
  }
  subs.forEach((f) => f());
}

export function setHomeDraft(text: string) {
  draft = text;
  save();
}

/** Its words started from New task instead. */
export const clearHome = () => setHomeDraft("");

export const useHomeDraft = (): string =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => draft,
  );

// ---- what it sent ----

const away = () => getState().view !== "home" || getDesk().mode !== "new";
/** To the box, whichever of Home's views was up. */
const showBox = () => {
  chooseMode("new");
  setState({ view: "home" });
};

export const homeOut = new HomeOut<HomeHow>({
  async start({ how, open }) {
    const r = await startIn(how.projectId, how.text, how.how);
    const project = getState().projects[how.projectId];
    if (project) rememberUsed(repoKey(project.repo_path), how.used, how.defaults);
    // Seen on Home's own row while you're there.
    if (away() && !open) flash(r.note, 5000, r.agentId ? { label: "Open", run: () => openThread(r.agentId!) } : null);
    return { thread: r.agentId, note: r.note };
  },
  opened: (_, thread) => openWhenThere(thread),
  failed: (o, why) => away() && flash(`Couldn't start it in ${o.where}: ${why}`, 10_000, { label: "Home", run: showBox }),
  keep(texts) {
    waiting = texts;
    save();
  },
  after(ms, f) {
    const t = setTimeout(f, ms);
    return () => clearTimeout(t);
  },
});

export const useHomeOut = (): readonly Out<HomeHow>[] => useSyncExternalStore(homeOut.subscribe, () => homeOut.current);

/** Take one back into the box, by Undo or after it failed. */
export function undoHome(id: string) {
  const text = homeOut.takeBack(id);
  if (text !== null) setHomeDraft(putBack(draft, text));
}

/** Leaving Home with a task still held: it starts all the same, and Undo
 *  comes along. */
export function homeLeft() {
  const held = homeOut.current.filter((o) => o.state === "held");
  if (!held.length) return;
  const undo = () => {
    for (const o of [...held].reverse()) undoHome(o.id);
    showBox();
  };
  flash(held.length > 1 ? `Starting ${held.length} tasks` : `Starting in ${held[0].where}`, HOLD_MS, { label: "Undo", run: undo });
}
