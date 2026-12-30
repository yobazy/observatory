// Home's box (S172, components/Home.tsx and the phone's Home tab): where
// what you typed goes, worked out as you type and said under the box before
// anything is sent. A project named in the words is that project. Otherwise
// the words are matched with what each project is about and what its threads
// have been on. When that isn't clear, you pick from the likeliest few: a
// task never starts somewhere on a weak guess. A question goes to the
// assistant, a pasted list to Dispatch. Pure, so its tests run under plain
// Node and the phone shares it.
import { inProjects, isAnswer, isQuestion, isRequest, petRoute, saidLaunch, type CodexModel, type PetRoute } from "./cornerPet.ts";
import { helperSaid } from "./paletteAsk.ts";
import { spoken } from "./leadNamed.ts";
import { isPlain } from "./plainWords.ts";
import { nicknames } from "./projectNickname.ts";
import type { QuickTargets } from "./quickEntry.ts";
import { words } from "./threadIndex.ts";

/** What's known of a project, for matching a task with it. */
export interface HomeProject {
  id: string;
  name: string;
  /** What it's for: its card's description, skills and kinds of task. */
  about: string;
  /** What each of its threads has been on: its name, branch and prompts. */
  threads: string[];
  /** When something was last asked in it (ms). */
  at: number;
}

export type Guess =
  /** `because`: the words that said so; empty when it was named. */
  | { sure: true; id: string; because: string[] }
  | { sure: false; ids: string[] };

/** Projects offered when it isn't clear. */
export const OFFERED = 3;
/** A match has to be at least this good (a word only that project has is
 *  about 1), this many times the next one, and on this many words. */
const ENOUGH = 1.5;
const CLEAR = 1.8;
/** And further ahead than that while either has had few threads: replayed on
 *  real work, a short history was wrong twice as often. */
const CLEAR_THIN = 2.5;
const THIN = 50;
const WORDS = 2;
/** How much more a project used just now counts than one from long ago. */
const RECENT = 1;
/** Threads of another project with a project's name in them, for the name to be an everyday word. */
const EVERYDAY = 3;
/** One nothing was asked in for this long is offered, never assumed. */
const QUIET_MS = 30 * 86_400_000;

/** Dates and numbers turn up in every project's work. */
const DATED = /^\d+$|^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)$/;

interface Known {
  about: Set<string>;
  said: Map<string, number>;
}
/** Each project's words, read once: this runs on every key. */
const read = new WeakMap<HomeProject, Known>();

function wordsOf(p: HomeProject): Known {
  let k = read.get(p);
  if (k) return k;
  k = { about: words(`${p.name} ${p.about}`), said: new Map() };
  for (const t of p.threads) for (const w of words(t)) k.said.set(w, (k.said.get(w) ?? 0) + 1);
  read.set(p, k);
  return k;
}

/** Its name is a word other projects' threads use too ("pipelines"), so
 *  seeing it in a task doesn't say the task is for it. */
function everyday(id: string, projects: readonly HomeProject[]): boolean {
  const name = [...words(projects.find((p) => p.id === id)?.name ?? "")];
  return projects.some((p) => p.id !== id && name.every((w) => (wordsOf(p).said.get(w) ?? 0) >= EVERYDAY));
}

/** The projects `text` names, whole or by part of the name. `sure`: it can go
 *  by them; the rest could be everyday words. `because`: the part that was said. */
function namesIn(text: string, projects: readonly HomeProject[]): { sure: string[]; maybe: string[]; because: string[] } {
  const whole = inProjects(text, projects);
  const nameOf = (id: string) => projects.find((p) => p.id === id)?.name ?? "";
  // "Time tracking" is that project, not also part of a longer name.
  const covered = whole.map((id) => words(nameOf(id)));
  const part = nicknames(text, projects).filter((n) => !whole.includes(n.id) && !covered.some((c) => [...words(n.said)].every((w) => c.has(w))));
  const vague = whole.filter((id) => everyday(id, projects) && !new RegExp(`(?<![\\w-])${spoken(nameOf(id))}\\s+(?:project|repo)\\b`, "i").test(text));
  const meant = part.filter((n) => n.meant);
  return {
    sure: [...whole.filter((id) => !vague.includes(id)), ...meant.map((n) => n.id)],
    maybe: [...vague, ...part.filter((n) => !n.meant).map((n) => n.id)],
    because: whole.length ? [] : [...new Set(meant.map((n) => n.said))],
  };
}

/** Which project `text` is for. Null with no projects. `whole`: every
 *  machine's projects are in; until then the only one isn't the only one. */
export function guessProject(text: string, projects: readonly HomeProject[], now = Date.now(), whole = true): Guess | null {
  if (!projects.length) return null;
  const names = namesIn(text, projects);
  if (projects.length === 1) return whole || names.sure.length ? { sure: true, id: projects[0].id, because: [] } : { sure: false, ids: [projects[0].id] };
  const wholly = inProjects(text, projects);
  const named = [...wholly, ...names.sure.filter((id) => !wholly.includes(id))];
  if (named.length === 1 && names.sure.length) return { sure: true, id: named[0], because: names.because };
  const recent = [...projects].sort((a, b) => b.at - a.at);
  const offer = (first: string[]) => ({ sure: false as const, ids: [...new Set([...first, ...recent.map((p) => p.id)])].slice(0, OFFERED) });
  if (named.length > 1) return offer(named);

  const want = [...words(text)].filter((w) => !DATED.test(w) && !isPlain(w));
  const known = projects.map((p) => ({ p, ...wordsOf(p) }));
  const scored = known
    .map(({ p, about, said }) => {
      let score = 0;
      const because: [string, number][] = [];
      for (const w of want) {
        // A word every project uses says nothing about which.
        const holders = known.filter((k) => k.about.has(w) || k.said.has(w)).length;
        if (!holders) continue;
        // 1 for a word only one has, however many projects there are.
        const rare = Math.log(projects.length / holders) / Math.log(projects.length);
        // Threads count for less each time, and for less in a project with
        // many of them, or the busiest would win every guess.
        const part = rare * ((about.has(w) ? 3 : 0) + Math.log1p(said.get(w) ?? 0) / (1 + Math.log10(1 + p.threads.length) / 2));
        if (part > 0) because.push([w, part]);
        score += part;
      }
      // The one you're in the middle of is likelier than one from last month.
      score *= 1 + RECENT / (1 + Math.max(0, now - p.at) / 86_400_000);
      return { id: p.id, score, at: p.at, thin: p.threads.length < THIN, because: because.sort((a, b) => b[1] - a[1]).map(([w]) => w) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || b.at - a.at);
  const [top, next] = scored;
  const ahead = top?.thin || next?.thin ? CLEAR_THIN : CLEAR;
  const clear = top && top.because.length >= WORDS && top.score >= ENOUGH && top.score >= ahead * (next?.score ?? 0);
  if (clear && (!named.length || named[0] === top.id) && now - top.at < QUIET_MS) return { sure: true, id: top.id, because: top.because.slice(0, 3) };
  return offer([...named, ...names.maybe, ...scored.map((s) => s.id)]);
}

export type HomePick = { to: "chat" } | { to: "assistant" } | { to: "project"; id: string };

export type HomeRoute =
  /** A pasted list: one task each, for Dispatch to route. */
  | { to: "list"; count: number }
  /** `because`: what the guess went by; none when named or picked. */
  | { to: "project"; id: string; name: string; text: string; because: string[] }
  /** A chat of its own, in no project (chats.ts): picked, or said so. */
  | { to: "chat" }
  /** Not clear: pick one of these. */
  | { to: "pick"; options: { id: string; name: string }[] }
  /** No project to start anything in yet. */
  | { to: "empty" }
  | Exclude<PetRoute, { to: "idea" | "project" }>;

const BULLET = /^(?:[-*+•]|\d+[.)])\s+\S|^\[[ xX]?\]\s+\S/;

/** How many things a pasted list has: every line that isn't indented starts
 *  as a list's do. Null for a task that goes over several lines, or that has
 *  a list in it. */
export function listed(text: string): number | null {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !/^\s/.test(l));
  return lines.length > 1 && lines.every((l) => BULLET.test(l)) ? lines.length : null;
}

/** For whoever minds the work, even naming a project: "merge the storefront
 *  PR", "don't touch storefront tonight". "Don't show the badge" is a task. */
const MINDS = /^(?:please\s+)?(?:(?:go ahead and\s+)?(?:merge|approve)\s+(?:[\w-]+\s+){0,4}(?:prs?|pull requests?|branch(?:es)?|#?\d+)\b|(?:don['’]?t|do not)\s+(?:merge|touch)\b|(?:make a |take a )?note\s+(?:that|down|to)\b|remember\s+(?:that|to|i|we)\b|(?:ask|tell|message)\s+(?:(?!for\b)[\w-]+\s+){0,3}lead\s+(?:to|that|about|if|whether|what|how|why|not)\b)/i;

/** Words to think with, not work to start: "let's brainstorm names", "brain
 *  dump: …". One that opens with no "let's" has to stand alone or go on to
 *  what it's about: "new chat button is misaligned" is a task. */
const TALK = /^(?:(?:ok|okay|so|hey|hi)[\s,]+)*(?:(?:let['’]?s|let me|can we|i (?:just )?(?:want|need) to|i['’]d like to|help me)\s+(?:just\s+)?(?:(?:chat|talk)(?=\s*(?:$|[.,:!?\n]|(?:about|through|over)\b))|(?:brainstorm|brain[\s-]?dump)\b|think (?:out loud|about|through|this through|it through)\b)|(?:brainstorm(?:ing)?|brain[\s-]?dump|(?:just )?thinking out loud|new chat|start a (?:new )?chat|just chat(?:ting)?)(?=\s*(?:$|[.,:!?\n–—]|- |(?:about|on|with me)\b))|brainstorm\s+(?:some|a few|names?|ideas?|ways|how|what|why|whether)\b)/i;

/** Whether `text` asks to talk something over, naming no project. About a
 *  project, it's a thread there, which can read the code. */
export const isTalk = (text: string, projects: readonly { id: string; name: string }[]) => TALK.test(text.trim()) && !inProjects(text, projects).length;

/** Where `text` goes. One picked by hand wins. */
export function homeRoute(text: string, t: QuickTargets, projects: readonly HomeProject[], picked: HomePick | null = null, codex: readonly CodexModel[] = [], now = Date.now(), whole = true): HomeRoute {
  const said = text.trim();
  if (!said) return { to: "nothing" };
  const nameOf = (id: string) => projects.find((p) => p.id === id)?.name ?? "";
  if (picked?.to === "project" && nameOf(picked.id)) return { to: "project", id: picked.id, name: nameOf(picked.id), text: said, because: [] };
  if (picked?.to === "chat") return { to: "chat" };
  if (picked?.to === "assistant") {
    const r = petRoute(said, t, picked, codex);
    if (r.to === "assistant" || r.to === "away") return r;
  }
  if (isTalk(said, projects)) return { to: "chat" };
  const count = listed(text);
  if (count) return { to: "list", count };
  const r = petRoute(said, t, null, codex);
  const rest = saidLaunch(said, codex)?.rest || said;
  // What the pet would ask the assistant about is a task here, unless it's a
  // question, an answer, or said to the assistant or the lead by name.
  const task = (!isQuestion(rest) || isRequest(rest)) && !isAnswer(said) && !MINDS.test(rest) && !helperSaid(rest) && !helperSaid(said);
  const starts = r.to === "idea" || r.to === "project" || (task && (r.to === "assistant" || r.to === "away" || (r.to === "nobody" && !r.quiet)));
  if (!starts) return r as Exclude<PetRoute, { to: "idea" | "project" }>;
  // "In storefront, fix the badge", or "start a task in …": there, without the words that say so.
  const opened = r.to === "project" && r.text !== said && nameOf(r.id) ? r : null;
  if (opened) return { to: "project", id: opened.id, name: opened.name, text: opened.text, because: [] };
  const guess = guessProject(rest, projects, now, whole);
  if (!guess) return { to: "empty" };
  if (guess.sure) return { to: "project", id: guess.id, name: nameOf(guess.id), text: said, because: guess.because };
  return { to: "pick", options: guess.ids.map((id) => ({ id, name: nameOf(id) })) };
}

/** The projects a question names, to ask it in one of them instead: it goes
 *  to the assistant, or to nobody when none can be reached. None once you've
 *  picked who to ask, or for words that are the assistant's either way. */
export function askedAbout(text: string, route: HomeRoute, projects: readonly HomeProject[], picked: HomePick | null = null): { id: string; name: string }[] {
  if (picked || !(route.to === "assistant" || route.to === "away" || (route.to === "nobody" && !route.quiet))) return [];
  if (!isQuestion(text) || isAnswer(text) || helperSaid(text)) return [];
  const { sure, maybe } = namesIn(text, projects);
  const ids = sure.length ? sure : maybe;
  return ids.slice(0, OFFERED).map((id) => ({ id, name: projects.find((p) => p.id === id)?.name ?? "" }));
}
