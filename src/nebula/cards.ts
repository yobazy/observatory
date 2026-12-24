// Project cards: what lives in each project and how tasks run there, so
// Dispatch's router has something to route against. A card is drafted from
// the notes a project keeps for agents (CLAUDE.md, AGENTS.md, skills) and its
// README, then edited by hand. Like dispatch.ts, it keeps its own small
// store in localStorage rather than a slot in store.ts, so drafting and
// storage can be tested without the rest of the app.
//
// Cards are keyed by project id. Home, where errands and scheduling run, can
// be a project's card flagged `isHome`, or a plain folder that isn't a nebula
// project: that card is keyed `folder:<path>` and exists only while it's Home.
import { canLead } from "./leadModel.ts";
import type { AgentKind } from "./types";
import { useSyncExternalStore } from "react";
import type { LeadLevel } from "./leadLevel";
import { careDefaultOf, type CareDefault } from "./care.ts";
import { sharedFilesOf, type SharedFile } from "./sharedFileList.ts";

/** Isolated: each task gets its own worktree. Shared: tasks run side by side
 *  in the main checkout, at most `concurrency` at once. */
export type RunPolicy = "isolated" | "shared";

/** How a project's threads get their tool calls approved: Claude Code asks
 *  you as usual, a judge model answers what it would ask (Reviewer
 *  approves), or they run free. */
export type PermissionLevel = "ask" | "review" | "free";

export interface ProjectCard {
  /** What lives in the project, in a few sentences. */
  description: string;
  /** Skill names (the folder names under `.claude/skills`). */
  skills: string[];
  /** Each skill's own description, from its SKILL.md frontmatter, by name. */
  skillNotes: Record<string, string>;
  /** Kinds of task that belong here, e.g. "job applications". */
  taskKinds: string[];
  policy: RunPolicy;
  /** How many tasks may run at once under the Shared policy; at least 1. */
  concurrency: number;
  isHome: boolean;
  /** The folder Home's sessions run in; null unless this card is Home. */
  homeFolder: string | null;
  /** How Home books time for tasks ("check my calendar, ask, then book it").
   *  Empty: nothing is scheduled, `you` tasks just wait on the board. */
  schedulingInstruction: string;
  /** Push a thread's branch each time its turn ends (autopush.ts), so other
   *  machines have the latest work. Off unless turned on. */
  pushAfterTurn: boolean;
  /** Today's spend, in API-equivalent dollars, past which this project's
   *  pending Dispatch tasks wait (budgetHold.ts). Unset: no budget of its own. */
  dailyBudget?: number;
  /** The commands a finished task's changes are checked with before it shows
   *  as done (review.ts): drafted from CLAUDE.md's `## Checks` block, else
   *  package.json's test and lint scripts. Unset: never drafted (a card saved
   *  before checks existed); empty: nothing to check. */
  checks?: string[];
  /** The check before "done" is turned off for this project. */
  reviewOff?: boolean;
  /** How its threads' tool calls are approved (permissions.ts), read through
   *  projectPermissions(). Unset: the app's default (Settings, Ask until
   *  changed); "ask": Claude Code asks as usual; "review": a judge model
   *  answers its prompts and passes you what it's unsure of
   *  (permission_judge.rs); "free": they start in bypass mode and never
   *  ask, within permissions.rs's limits (run_free_launch.rs). Cards saved before the default existed never
   *  stored "ask", so they follow it, and it starts at Ask. */
  permissions?: PermissionLevel;
  /** On Reviewer approves, the lead that decides its threads' deletes and
   *  resets (S156, permission_lead.rs), by agent id: a name could be any
   *  thread's. Unset: off, and you're asked. saveLead() moves it along when
   *  that lead is restarted. */
  leadDecides?: string;
  /** The care its threads get when they have no level of their own (care.ts
   *  effectiveCare). Unset: the app's default. */
  care?: CareDefault;
  /** "Keep threads to this project" is off (scopes.ts): its task threads
   *  aren't stopped from acting outside it. Unset: they're kept to it. */
  scopeOff?: boolean;
  /** Run in a new worktree right after Observatory creates it (workspaceHooks.ts),
   *  e.g. `npm install`. Unset or empty: nothing runs. */
  setupCommand?: string;
  /** Run in a worktree just before Observatory removes it. */
  archiveCommand?: string;
  /** Also run the repo's own `orca.yaml` `scripts.setup` / `scripts.archive`
   *  when no command is set here. Off unless on, since it's code from the repo. */
  useOrcaYaml?: boolean;
  /** Paths a new worktree gets from the main checkout before its setup
   *  script, copied or linked (sharedFiles.ts). Unset or empty: none. */
  sharedFiles?: SharedFile[];
  /** The project's lead (lead.ts): a long-lived thread told of each task's
   *  turn ends, failures, waits and PRs. Unset: no lead, and nothing sent. */
  lead?: CardLead;
  /** The branch its new work starts from (startFrom.ts workBase): New task,
   *  Dispatch and leads. Unset: Settings' base, else origin's default. */
  startFrom?: string;
}

/** A lead as its card keeps it: its thread, the model it's switched to, and
 *  the notes file it keeps (outside the repo). */
export interface CardLead {
  agentId: string;
  /** The agent it runs on; unset is a lead from before that was picked
   *  (leadModel.ts leadRunOf()). */
  kind?: AgentKind;
  /** "" is its agent's default. */
  model: string;
  effort?: string;
  notes: string;
  /** The pixel-pets animal it is in the sidebar and the dialogue (S27,
   *  leadChat.ts); unset is one picked from the project's name. */
  pet?: { kind: string; coat: string };
  /** How far the lead may go (leadLevel.ts, read through levelOf()). */
  level?: LeadLevel;
  /** S28's "Let the lead start and nudge threads", from before levels: on
   *  reads as level 3. Read only, never written. */
  acts?: boolean;
  /** Its started tasks that may run at once; unset is DEFAULT_MAX_TASKS. */
  maxTasks?: number;
  /** How it talks ("dry and brief"), and your instructions to it, both put
   *  in its prompt after the app's rules (lead.ts voiceSection()). */
  personality?: string;
  instructions?: string;
  /** The threads it was before it was restarted, last one last: what still
   *  waited in them is told to this one (leadLater.ts). */
  after?: string[];
}

/** A file a card is drafted from, its path relative to the project root. */
export interface SourceFile {
  path: string;
  text: string;
}

export interface CardSources {
  files: SourceFile[];
  isGitRepo: boolean;
}

const KEY = "observatory.cards";
/** Longest drafted description; the rest is the user's to add. */
export const MAX_DESCRIPTION = 400;
const FOLDER = "folder:";

/** The key of a Home card for a plain folder. */
export const folderKey = (path: string) => FOLDER + path;
export const isFolderKey = (key: string) => key.startsWith(FOLDER);

/** YAML frontmatter at the top of a Markdown file, and the body after it. */
function splitFrontmatter(text: string): { front: string; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return m ? { front: m[1], body: text.slice(m[0].length) } : { front: "", body: text };
}

/** A frontmatter field's value: inline, quoted, or a `>`/`|` block below it. */
function frontField(front: string, name: string): string {
  const lines = front.split(/\r?\n/);
  const at = lines.findIndex((l) => new RegExp(`^${name}\\s*:`).test(l));
  if (at < 0) return "";
  const inline = lines[at].replace(/^[^:]*:\s*/, "").trim();
  if (inline && !/^[>|][+-]?$/.test(inline)) return inline.replace(/^(["'])(.*)\1$/, "$2").trim();
  const block: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (!/^\s/.test(l) && l.trim()) break;
    block.push(l.trim());
  }
  return block.join(" ").replace(/\s+/g, " ").trim();
}

/** Cut `text` to `max` characters at a word, marking the cut. */
function cap(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The first prose paragraphs of a Markdown file, up to `max` characters:
 *  headings, code, tables, badges, HTML and rules are skipped. */
export function excerpt(markdown: string, max = MAX_DESCRIPTION): string {
  const { body } = splitFrontmatter(markdown);
  const paragraphs: string[] = [];
  let current: string[] = [];
  let fenced = false;
  const end = () => {
    if (current.length) paragraphs.push(current.join(" "));
    current = [];
  };
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      end();
      continue;
    }
    if (fenced) continue;
    const skip =
      !line ||
      /^#{1,6}(\s|$)/.test(line) ||
      /^(<|\|)/.test(line) ||
      /^\[?!\[/.test(line) ||
      /^([-*_])(\s*\1){2,}$/.test(line) ||
      /^=+$|^-+$/.test(line);
    if (skip) end();
    else current.push(line);
    if (paragraphs.join(" ").length >= max || paragraphs.length >= 2) break;
  }
  end();
  // Inline Markdown that reads as noise in a plain-text description.
  const text = paragraphs
    .slice(0, 2)
    .join("\n\n")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]{1,3}([^*_`]+)[*_`]{1,3}/g, "$1");
  return cap(text.trim(), max);
}

/** The commands in a Markdown file's `## Checks` section: each line of its
 *  code blocks, blank lines and `#` comments left out. */
export function checksBlock(markdown: string): string[] {
  const lines = splitFrontmatter(markdown).body.split(/\r?\n/);
  const at = lines.findIndex((l) => /^##\s+checks\s*$/i.test(l.trim()));
  if (at < 0) return [];
  const out: string[] = [];
  let fenced = false;
  for (const raw of lines.slice(at + 1)) {
    const line = raw.trim();
    if (!fenced && /^#{1,2}\s/.test(line)) break;
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced || !line || line.startsWith("#")) continue;
    // A trailing comment ("npm test   # unit tests") isn't part of the command.
    const command = line.replace(/\s+#\s.*$/, "").trim();
    if (command && !out.includes(command)) out.push(command);
  }
  return out;
}

/** The checks a card is drafted with: CLAUDE.md's (else AGENTS.md's) `##
 *  Checks` block, else package.json's `test` and `lint` scripts. */
export function draftChecks(files: SourceFile[]): string[] {
  for (const re of [/^CLAUDE\.md$/i, /^AGENTS\.md$/i]) {
    for (const f of files.filter((f) => re.test(f.path))) {
      const found = checksBlock(f.text);
      if (found.length) return found;
    }
  }
  const pkg = files.find((f) => f.path === "package.json");
  if (!pkg) return [];
  let scripts: Record<string, unknown> = {};
  try {
    scripts = JSON.parse(pkg.text)?.scripts ?? {};
  } catch {
    return [];
  }
  const out: string[] = [];
  if (typeof scripts.test === "string") out.push("npm test");
  if (typeof scripts.lint === "string") out.push("npm run lint");
  return out;
}

/** Where a description is drafted from, in order of preference. */
const DESCRIBED_BY = [/^CLAUDE\.md$/i, /^AGENTS\.md$/i, /^README/i];
const SKILL = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/i;

/** A first card for a project, from its files: the first meaningful
 *  paragraphs of CLAUDE.md, AGENTS.md or the README, and its skills. A git
 *  repo starts Isolated; a plain folder can't have worktrees, so Shared. */
export function draftCard(sources: CardSources): ProjectCard {
  let description = "";
  for (const re of DESCRIBED_BY) {
    for (const f of sources.files.filter((f) => re.test(f.path))) {
      description ||= excerpt(f.text);
    }
  }
  const skills: string[] = [];
  const skillNotes: Record<string, string> = {};
  for (const f of sources.files) {
    const name = SKILL.exec(f.path)?.[1];
    if (!name || skills.includes(name)) continue;
    skills.push(name);
    const note = frontField(splitFrontmatter(f.text).front, "description");
    if (note) skillNotes[name] = cap(note, 200);
  }
  return {
    description,
    skills,
    skillNotes,
    taskKinds: [],
    policy: sources.isGitRepo ? "isolated" : "shared",
    concurrency: 1,
    isHome: false,
    homeFolder: null,
    schedulingInstruction: "",
    checks: draftChecks(sources.files),
    pushAfterTurn: false,
  };
}

/** The card under another policy. Shared starts at one task at a time. */
export function withPolicy(card: ProjectCard, policy: RunPolicy): ProjectCard {
  return { ...card, policy, concurrency: normalConcurrency(card.concurrency) };
}

export function withConcurrency(card: ProjectCard, n: number): ProjectCard {
  return { ...card, concurrency: normalConcurrency(n) };
}

const normalConcurrency = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;

/** Whether Home can book time for `you` tasks: it has an instruction for it. */
export function canSchedule(home: ProjectCard | null | undefined): boolean {
  return !!home?.isHome && home.schedulingInstruction.trim() !== "";
}

/** A comma- or newline-separated field as a list, blanks and repeats dropped. */
export function splitList(text: string): string[] {
  return [...new Set(text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))];
}

const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

/** A stored card as a whole one: missing or bad fields get their defaults. */
function normalize(x: unknown): ProjectCard | null {
  if (!x || typeof x !== "object") return null;
  const c = x as Partial<ProjectCard>;
  const notes = c.skillNotes && typeof c.skillNotes === "object" ? c.skillNotes : {};
  return {
    description: typeof c.description === "string" ? c.description : "",
    skills: strings(c.skills),
    skillNotes: Object.fromEntries(Object.entries(notes).filter(([, v]) => typeof v === "string")),
    taskKinds: strings(c.taskKinds),
    policy: c.policy === "shared" ? "shared" : "isolated",
    concurrency: normalConcurrency(c.concurrency),
    isHome: c.isHome === true,
    homeFolder: typeof c.homeFolder === "string" ? c.homeFolder : null,
    schedulingInstruction: typeof c.schedulingInstruction === "string" ? c.schedulingInstruction : "",
    pushAfterTurn: c.pushAfterTurn === true,
    ...(typeof c.dailyBudget === "number" && Number.isFinite(c.dailyBudget) && c.dailyBudget > 0
      ? { dailyBudget: c.dailyBudget }
      : {}),
    ...(Array.isArray(c.checks) ? { checks: strings(c.checks).map((x) => x.trim()).filter(Boolean) } : {}),
    ...(c.reviewOff === true ? { reviewOff: true } : {}),
    ...(permissionOf(c.permissions) ? { permissions: permissionOf(c.permissions) } : {}),
    ...(typeof c.leadDecides === "string" && c.leadDecides ? { leadDecides: c.leadDecides } : {}),
    ...(careDefaultOf(c.care) ? { care: careDefaultOf(c.care) } : {}),
    ...(c.scopeOff === true ? { scopeOff: true } : {}),
    ...(typeof c.setupCommand === "string" && c.setupCommand.trim() ? { setupCommand: c.setupCommand } : {}),
    ...(typeof c.archiveCommand === "string" && c.archiveCommand.trim() ? { archiveCommand: c.archiveCommand } : {}),
    ...(c.useOrcaYaml === true ? { useOrcaYaml: true } : {}),
    ...(leadOf(c.lead) ? { lead: leadOf(c.lead)! } : {}),
    ...(sharedFilesOf(c).length ? { sharedFiles: sharedFilesOf(c) } : {}),
    ...(typeof c.startFrom === "string" && c.startFrom.trim() ? { startFrom: c.startFrom.trim() } : {}),
  };
}

function leadOf(x: unknown): CardLead | null {
  if (!x || typeof x !== "object") return null;
  const l = x as Partial<CardLead>;
  if (typeof l.agentId !== "string" || !l.agentId) return null;
  return {
    agentId: l.agentId,
    ...(canLead(l.kind) ? { kind: l.kind } : {}),
    model: typeof l.model === "string" ? l.model : "",
    ...(typeof l.effort === "string" && l.effort ? { effort: l.effort } : {}),
    notes: typeof l.notes === "string" ? l.notes : "",
    ...(l.pet && typeof l.pet.kind === "string" && typeof l.pet.coat === "string" ? { pet: { kind: l.pet.kind, coat: l.pet.coat } } : {}),
    ...(l.level === 1 || l.level === 2 || l.level === 3 || l.level === 4 ? { level: l.level } : l.acts === true ? { acts: true } : {}),
    ...(typeof l.maxTasks === "number" && Number.isFinite(l.maxTasks) && l.maxTasks >= 1 ? { maxTasks: Math.floor(l.maxTasks) } : {}),
    ...(typeof l.personality === "string" && l.personality.trim() ? { personality: l.personality } : {}),
    ...(typeof l.instructions === "string" && l.instructions.trim() ? { instructions: l.instructions } : {}),
    ...(Array.isArray(l.after) && l.after.length ? { after: l.after.filter((x): x is string => typeof x === "string").slice(-5) } : {}),
  };
}

export type Cards = Record<string, ProjectCard>;

/** The saved cards, as last written; none when there are none or they can't be read. */
export function loadCards(): Cards {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const out: Cards = {};
    for (const [k, v] of Object.entries(raw?.cards ?? {})) {
      const card = normalize(v);
      if (card) out[k] = card;
    }
    return out;
  } catch {
    return {};
  }
}

let cards: Cards | null = null;
const listeners = new Set<() => void>();

export function allCards(): Cards {
  return (cards ??= loadCards());
}

export function cardFor(key: string): ProjectCard | null {
  return allCards()[key] ?? null;
}

/** Drop what's in memory and read the cards from storage again. */
export function reloadCards() {
  cards = loadCards();
  listeners.forEach((l) => l());
}

// Another window saved the cards (a lead it started, say): isLeadThread()
// goes by the leads' ids on them, so read them afresh.
if (typeof window !== "undefined") window.addEventListener?.("storage", (e) => e.key === KEY && reloadCards());

function write(next: Cards) {
  cards = next;
  try {
    localStorage.setItem(KEY, JSON.stringify({ cards: next }));
  } catch {
    // Without storage the cards last until the app quits.
  }
  listeners.forEach((l) => l());
}

/** Called on every change to a card. */
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCards(): Cards {
  return useSyncExternalStore(subscribe, allCards);
}

/** There is one Home: when another card had it, it's cleared. A plain
 *  folder's card goes with it, since it's a card only for being Home. */
function withoutOtherHomes(all: Cards, key: string): Cards {
  const out: Cards = {};
  for (const [k, c] of Object.entries(all)) {
    if (k === key || !c.isHome) out[k] = c;
    else if (!isFolderKey(k)) out[k] = { ...c, isHome: false, homeFolder: null };
  }
  return out;
}

/** Save a card. Flagging it Home takes Home from whichever card had it. A
 *  plain folder's card is always Home and always Shared. */
export function saveCard(key: string, card: ProjectCard) {
  let next = normalize(card)!;
  if (isFolderKey(key)) {
    next = { ...withPolicy(next, "shared"), isHome: true, homeFolder: next.homeFolder ?? key.slice(FOLDER.length) };
  }
  if (!next.isHome) next.homeFolder = null;
  const all = next.isHome ? withoutOtherHomes(allCards(), key) : { ...allCards() };
  all[key] = next;
  write(all);
}

/** Change some of a card's fields, keeping the rest as saved now (a lead
 *  started meanwhile, say); `base` is the card to start from when the project
 *  has none saved yet (its draft). A field given as undefined is cleared. */
export function patchCard(key: string, patch: Partial<ProjectCard>, base: ProjectCard) {
  saveCard(key, { ...(cardFor(key) ?? base), ...patch });
}

/** The app-wide permissions default before it's changed in Settings. */
export const PERMISSIONS_DEFAULT: PermissionLevel = "ask";

export function permissionOf(x: unknown): PermissionLevel | undefined {
  return x === "ask" || x === "review" || x === "free" ? x : undefined;
}

/** How a project's threads get their tool calls approved: its card's own
 *  level, else the app's default. Everything that reads a project's
 *  permissions goes through this. */
export function projectPermissions(
  card: Pick<ProjectCard, "permissions"> | null | undefined,
  global: unknown,
): { level: PermissionLevel; from: "project" | "global" } {
  const own = permissionOf(card?.permissions);
  return own ? { level: own, from: "project" } : { level: permissionOf(global) ?? PERMISSIONS_DEFAULT, from: "global" };
}

/** The care a project's threads get when they have none of their own: its
 *  card's default, else the app's. */
export function projectCare(card: Pick<ProjectCard, "care"> | null | undefined, global: unknown): { level: CareDefault; from: "project" | "global" } {
  const own = careDefaultOf(card?.care);
  return own ? { level: own, from: "project" } : { level: careDefaultOf(global) ?? "standard", from: "global" };
}

export const PERMISSION_LABELS: Record<PermissionLevel, string> = { ask: "Ask me", review: "Reviewer approves", free: "Run free" };

/** Set or clear a card's lead, leaving the rest as saved; `base` is the card
 *  to start from when the project has none saved yet. */
export function saveLead(key: string, lead: CardLead | undefined, base?: ProjectCard) {
  const card = cardFor(key) ?? base;
  if (!card) return;
  const { lead: old, ...rest } = card;
  // The lead that decides deletes, started again: the same one, with a new id.
  const decides = lead && old && rest.leadDecides === old.agentId ? { leadDecides: lead.agentId } : {};
  saveCard(key, lead ? { ...rest, ...decides, lead } : rest);
}

export function removeCard(key: string) {
  const { [key]: _gone, ...rest } = allCards();
  write(rest);
}

/** Home's card and its key, or null when nothing is Home. */
export function homeCard(all: Cards = allCards()): { key: string; card: ProjectCard } | null {
  const hit = Object.entries(all).find(([, c]) => c.isHome);
  return hit ? { key: hit[0], card: hit[1] } : null;
}

/** Nothing is Home any more. */
export function clearHome() {
  write(withoutOtherHomes(allCards(), ""));
}

/** The card key for a folder picked as Home: the project's, when it is one. */
export function homeKeyFor(path: string, projects: { id: string; repo_path: string }[]): string {
  const trimmed = path.replace(/\/+$/, "");
  return projects.find((p) => p.repo_path.replace(/\/+$/, "") === trimmed)?.id ?? folderKey(trimmed);
}

/** Make a folder Home: its card (the project's, or a new one drafted from
 *  `sources`) flagged Home, running there. A folder that isn't a git repo
 *  has no worktrees to isolate tasks in, so it runs them Shared. */
export function setHomeFolder(key: string, folder: string, sources: CardSources): ProjectCard {
  const base = cardFor(key) ?? draftCard(sources);
  const card = sources.isGitRepo ? base : withPolicy(base, "shared");
  saveCard(key, { ...card, isHome: true, homeFolder: folder });
  return cardFor(key)!;
}
