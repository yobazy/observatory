// Sparks: short questions under the Ideas composer that get you writing
// when the page is blank or you're stuck. Each is about one of your
// projects or one of your open ideas, so it points somewhere real; picking
// one puts it over the composer and files the answer under its project.
// Free of the app, so the tests run under plain Node.

import type { Idea } from "./ideaList";

export interface Spark {
  prompt: string;
  /** The project an answer goes under; null is Unsorted. */
  project: string | null;
}

const ABOUT_PROJECT = [
  "What do you keep working around in {p}?",
  "What would make {p} feel calmer to use?",
  "Where would someone new to {p} get stuck first?",
  "What could {p} stop doing?",
  "If {p} learned one new trick this week, what would it be?",
  "What's the slowest part of {p}, end to end?",
];

const ABOUT_IDEA = [
  "What's the smallest first step for “{i}”?",
  "What would “{i}” look like if it were twice as bold?",
  "What gets easier once “{i}” is done?",
];

/** An idea's words cut to a few, on a word, for a question. */
export function shortText(text: string, max = 42): string {
  const one = text.replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

/** A small seeded random, so a round's sparks stay put until you ask for more. */
function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `n` sparks for this round: questions about the projects with the most
 *  open ideas (then the first few others) and about open ideas themselves,
 *  shuffled by `round`, spread over different projects where it can. With
 *  `focus` set, only that project's. */
export function sparks(
  ideas: Idea[],
  projects: { name: string; repo_path: string }[],
  round: number,
  n = 3,
  focus?: string | null,
): Spark[] {
  const open = ideas.filter((i) => !i.doneAt && !i.startedAs && (focus === undefined || i.project === focus));
  const counts = new Map<string, number>();
  for (const i of open) if (i.project) counts.set(i.project, (counts.get(i.project) ?? 0) + 1);
  const ranked = (focus === undefined ? projects : projects.filter((p) => p.repo_path === focus))
    .map((p, at) => ({ p, at, n: counts.get(p.repo_path) ?? 0 }))
    .sort((a, b) => b.n - a.n || a.at - b.at)
    .slice(0, 4)
    .map((x) => x.p);

  const pool: Spark[] = [];
  for (const p of ranked) for (const t of ABOUT_PROJECT) pool.push({ prompt: t.replace("{p}", p.name), project: p.repo_path });
  for (const i of [...open].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6))
    for (const t of ABOUT_IDEA) pool.push({ prompt: t.replace("{i}", shortText(i.text)), project: i.project });

  const next = rand(round + 1);
  for (let k = pool.length - 1; k > 0; k--) {
    const j = Math.floor(next() * (k + 1));
    [pool[k], pool[j]] = [pool[j], pool[k]];
  }
  const picked: Spark[] = [];
  const used = new Set<string | null>();
  for (const s of pool) {
    if (picked.length === n) break;
    if (used.has(s.project)) continue;
    used.add(s.project);
    picked.push(s);
  }
  for (const s of pool) {
    if (picked.length === n) break;
    if (!picked.includes(s)) picked.push(s);
  }
  return picked;
}
