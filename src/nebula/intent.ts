// Saying what you want (S142): ⌘K reads typed or dictated words ("go to
// garden", "tell the blog thread to run the tests", "answer 2 A") as one
// action on the app, which its "Do:" row runs. Pure and free of the app, so
// its tests load it under Node and the phone can take it later: the app
// hands in `world`, plain data built from its store (intentWorld.ts), and
// runs what comes back (intentRun.ts).
import { rankScored, type GoToItem } from "./goTo.ts";
import { scoreSetting } from "./settingsSearch.ts";
import type { SettingEntry } from "./settingsRows.ts";

// ---- The world the words are read against ----

export interface WorldProject {
  id: string;
  name: string;
  /** The machine it's on; null for this one. */
  machine: string | null;
}

export interface WorldThread {
  id: string;
  name: string;
  /** Its project's id and name. */
  project: string;
  projectName: string;
  branch: string;
  machine: string | null;
  /** Mid-turn, so a message waits for its turn to end. */
  busy: boolean;
  needsYou: boolean;
  /** When it last changed, larger is later. */
  recentAt: number;
}

/** Where a page opens: a view of its own, a tab of the Threads page, or the map. */
export type PageGo =
  | { view: "home" | "matrix" | "inbox" | "stages" | "ideas" | "automations" | "usage" | "activity" | "metrics" | "dispatch" }
  | { threads: "active" | "needs" | "working" | "done" | "archived" }
  | { map: true };

export interface Page {
  id: string;
  /** How a row names it: "Open Matrix". */
  label: string;
  /** What you'd call it, lowercased, each said whole. */
  words: string[];
  go: PageGo;
}

export const PAGES: Page[] = [
  { id: "threads", label: "Threads", words: ["threads", "all threads", "every thread", "all the threads"], go: { threads: "active" } },
  {
    id: "needs",
    label: "Threads › Needs you",
    words: ["what needs me", "what needs you", "needs me", "needs you", "waiting", "what's waiting", "what is waiting", "what's waiting on me"],
    go: { threads: "needs" },
  },
  {
    id: "working",
    label: "Threads › Working",
    words: ["working", "what's working", "what is working", "what's running", "what is running", "running"],
    go: { threads: "working" },
  },
  { id: "done", label: "Threads › Done", words: ["done", "finished", "what's done", "what is done", "what's finished"], go: { threads: "done" } },
  { id: "archived", label: "Threads › Archived", words: ["archived", "archived threads", "the archive"], go: { threads: "archived" } },
  { id: "home", label: "Home", words: ["home", "home page"], go: { view: "home" } },
  { id: "matrix", label: "Matrix", words: ["matrix", "the matrix"], go: { view: "matrix" } },
  { id: "inbox", label: "Decisions", words: ["decisions", "inbox", "decision"], go: { view: "inbox" } },
  { id: "stages", label: "Stages", words: ["stages"], go: { view: "stages" } },
  { id: "ideas", label: "Ideas", words: ["ideas"], go: { view: "ideas" } },
  { id: "automations", label: "Automations", words: ["automations"], go: { view: "automations" } },
  { id: "usage", label: "Usage", words: ["usage", "agent usage"], go: { view: "usage" } },
  { id: "activity", label: "Activity", words: ["activity"], go: { view: "activity" } },
  { id: "metrics", label: "Metrics", words: ["metrics"], go: { view: "metrics" } },
  { id: "dispatch", label: "Dispatch board", words: ["dispatch board", "dispatch", "capacity", "available resources", "machine capacity"], go: { view: "dispatch" } },
  { id: "map", label: "Map", words: ["map", "the map"], go: { map: true } },
];

export interface World {
  projects: WorldProject[];
  /** Threads that aren't archived. */
  threads: WorldThread[];
  pages: Page[];
  settingsTabs: readonly string[];
  settings: SettingEntry[];
  /** The thread open in the main view, by id; null for none. */
  openThread: string | null;
}

// ---- What the words become ----

export type Target =
  | { kind: "project"; id: string; name: string }
  | { kind: "thread"; id: string; name: string }
  | { kind: "page"; page: Page }
  | { kind: "settings"; tab?: string; row?: string };

export interface Answer {
  /** The decision's number; null when only a letter was said. */
  n: number | null;
  letter: string;
}

export type Action =
  | { kind: "navigate"; to: Target }
  | { kind: "startTask"; project: string; projectName: string; brief: string }
  | { kind: "sendToThread"; thread: string; threadName: string; text: string; busy: boolean }
  | { kind: "markDone"; thread: string; threadName: string }
  | { kind: "archive"; thread: string; threadName: string }
  | { kind: "answerDecision"; thread: string; threadName: string; answers: Answer[] };

/** One action and its row's words; `confirm` when it waits for a second Enter. */
export interface Choice {
  action: Action;
  line: string;
  confirm: boolean;
}

export type Intent =
  | { kind: "none" }
  | ({ kind: "do" } & Choice)
  /** `name` is the name as said, that each option matches. */
  | { kind: "pick"; name: string; options: Choice[] }
  | { kind: "missing"; line: string };

const NONE: Intent = { kind: "none" };
const missing = (line: string): Intent => ({ kind: "missing", line });
const NO_OPEN = "No thread is open";

// ---- Reading dictation ----

const FILLER = /^(?:please|can you|could you|would you|hey|um+|uh+|ok|okay)\b[,\s]*/i;
const NUMBER_WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9" };

/** The words as said, without the dictation around them: case kept, a final
 *  . ! or ? and leading "please", "can you", "hey" or "um" taken off. */
export function cleanSaid(text: string): string {
  let t = text.trim().replace(/[.!?]+$/, "").trim();
  for (let was = ""; was !== t; ) {
    was = t;
    t = t.replace(FILLER, "").trim();
  }
  return t.replace(/[’‘]/g, "'");
}

const KIND_WORD = /\s+(thread|project|page|tab)$/i;
type NameKind = "thread" | "project" | "page" | null;

/** A name as said: "the", "a" and "my" dropped, and a trailing "thread",
 *  "project", "page" or "tab", which says what kind of thing it names. */
export function nameOf(said: string): { name: string; kind: NameKind; whole: string } {
  let name = said
    .replace(/\b(?:the|a|an|my)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const whole = name;
  let kind: NameKind = null;
  const m = KIND_WORD.exec(name);
  if (m && name.length > m[0].length) {
    const w = m[1].toLowerCase();
    kind = w === "tab" ? "page" : (w as NameKind);
    name = name.slice(0, -m[0].length).trim();
  }
  return { name, kind, whole };
}

const low = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
/** A name compared whole: lowercased, without the words `nameOf` drops. */
export const plain = (s: string) => low(s.replace(/\b(?:the|a|an|my)\b/gi, " "));
const isThis = (name: string) => ["", "this", "it", "this one", "this thread", "it thread"].includes(low(name));

/** "A", "A and B", "A, B and C". */
export function andList(items: readonly (string | number)[]): string {
  const s = items.map(String);
  return s.length <= 1 ? (s[0] ?? "") : `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}`;
}

// ---- Names ----

type Named = GoToItem & { ref: { kind: "project"; p: WorldProject } | { kind: "thread"; t: WorldThread } };

function named(world: World, kinds: ("project" | "thread")[]): Named[] {
  const out: Named[] = [];
  if (kinds.includes("project"))
    for (const p of world.projects)
      out.push({ name: p.name, kind: "project", needsYou: false, isNew: false, machine: p.machine, recentAt: 0, ref: { kind: "project", p } });
  if (kinds.includes("thread"))
    for (const t of world.threads)
      out.push({
        name: t.name,
        kind: "thread",
        needsYou: t.needsYou,
        isNew: false,
        machine: t.machine,
        recentAt: t.recentAt,
        extra: [t.projectName, t.branch],
        ref: { kind: "thread", t },
      });
  return out;
}

type Found<T> = { kind: "one"; item: T } | { kind: "many"; items: T[] } | { kind: "none" };

/** What `name` names: a clear winner (the only exact name, or the only item
 *  in Go to's best kind of match), else up to 3 candidates, else nothing.
 *  `whole` is the name with its kind word still on, for a thread called
 *  "Go to page". */
function find(name: string, items: Named[], whole = name): Found<Named> {
  if (!name.trim()) return { kind: "none" };
  const called = items.filter((i) => plain(i.name) === plain(whole));
  if (whole !== name && called.length === 1) return { kind: "one", item: called[0] };
  const scored = rankScored(name, items);
  if (!scored.length) return { kind: "none" };
  const exact = scored.filter((s) => plain(s.item.name) === plain(name));
  if (exact.length === 1) return { kind: "one", item: exact[0].item };
  if (exact.length > 1) return { kind: "many", items: exact.slice(0, 3).map((s) => s.item) };
  const best = scored.filter((s) => s.tier === scored[0].tier);
  return best.length === 1 ? { kind: "one", item: best[0].item } : { kind: "many", items: best.slice(0, 3).map((s) => s.item) };
}

/** A thread named, or the open one for "this", "it" or nothing. */
function findThread(name: string, world: World): Found<WorldThread> | { kind: "closed" } {
  if (isThis(name)) {
    const t = world.threads.find((x) => x.id === world.openThread);
    return t ? { kind: "one", item: t } : { kind: "closed" };
  }
  const said = nameOf(name);
  const got = find(said.name, named(world, ["thread"]), said.whole);
  const threadOf = (n: Named) => (n.ref as { kind: "thread"; t: WorldThread }).t;
  if (got.kind === "one") return { kind: "one", item: threadOf(got.item) };
  if (got.kind === "many") return { kind: "many", items: got.items.map(threadOf) };
  return got;
}

/** " · pc" after a name another candidate shares on another machine. */
function twinNote<T extends { name: string; machine: string | null }>(item: T, all: T[]): string {
  const twin = all.some((o) => o !== item && plain(o.name) === plain(item.name) && o.machine !== item.machine);
  return twin ? ` · ${item.machine ?? "this Mac"}` : "";
}

// ---- Lines ----

const quoteOf = (s: string) => `“${s}”`;

function targetLine(to: Target, world: World): string {
  if (to.kind === "project") return `Open ${to.name}`;
  if (to.kind === "thread") {
    const t = world.threads.find((x) => x.id === to.id);
    return t ? `Open ${t.name} · ${t.projectName}` : `Open ${to.name}`;
  }
  if (to.kind === "page") return `Open ${to.page.label}`;
  const entry = to.row ? world.settings.find((e) => e.id === to.row) : undefined;
  return ["Open Settings", to.tab, entry?.label].filter(Boolean).join(" › ");
}

const answersLine = (answers: Answer[]) => answers.map((a) => (a.n === null ? a.letter : `${a.n} ${a.letter}`)).join(", ");

/** The row's words for `action`. */
export function actionLine(action: Action, world: World): string {
  switch (action.kind) {
    case "navigate":
      return targetLine(action.to, world);
    case "startTask":
      return `Start ${quoteOf(action.brief)} in ${action.projectName}`;
    case "sendToThread":
      return `${action.busy ? "Queue for" : "Tell"} ${action.threadName}: ${action.text}`;
    case "markDone":
      return `Mark ${action.threadName} done`;
    case "archive":
      return `Archive ${action.threadName} · ↩ twice`;
    case "answerDecision":
      return `Answer ${action.threadName}: ${answersLine(action.answers)}`;
  }
}

const choice = (action: Action, world: World): Choice => ({ action, line: actionLine(action, world), confirm: action.kind === "archive" });
const one = (action: Action, world: World): Intent => ({ kind: "do", ...choice(action, world) });

/** Several candidates for one name, each as its own action. */
function pickOf<T extends { name: string; machine: string | null }>(items: T[], make: (item: T) => Action, world: World, name: string): Intent {
  return {
    kind: "pick",
    name,
    options: items.map((item) => {
      const c = choice(make(item), world);
      return { ...c, line: c.line + twinNote(item, items) };
    }),
  };
}

// ---- Verbs ----

/** The thread verbs take: one, a pick, or the line saying why there's none. */
function onThread(name: string, world: World, make: (t: WorldThread) => Action): Intent {
  const got = findThread(name, world);
  if (got.kind === "closed") return missing(NO_OPEN);
  if (got.kind === "none") return missing(`No thread matches ${quoteOf(nameOf(name).name)}.`);
  if (got.kind === "one") return one(make(got.item), world);
  return pickOf(got.items, make, world, nameOf(name).name);
}

function navigate(said: string, world: World): Intent {
  const { name, kind, whole } = nameOf(said);
  if (!name) return NONE;
  const words = low(name);
  // Settings, alone or with what in it: "settings notifications", "notification settings".
  const settings = /^settings?\b\s*(.*)$/.exec(words) ?? /^(.*?)\s*\bsettings?$/.exec(words);
  if (settings && kind === null) return navigateSettings(settings[1].trim(), world);
  if (kind === null || kind === "page") {
    const page = world.pages.find((p) => p.words.includes(words));
    if (page) return one({ kind: "navigate", to: { kind: "page", page } }, world);
    if (kind === "page") return missing(`No page matches ${quoteOf(name)}.`);
  }
  const kinds: ("project" | "thread")[] = kind === "thread" ? ["thread"] : kind === "project" ? ["project"] : ["project", "thread"];
  const got = find(name, named(world, kinds), whole);
  const make = (n: Named): Action => ({
    kind: "navigate",
    to: n.ref.kind === "project" ? { kind: "project", id: n.ref.p.id, name: n.ref.p.name } : { kind: "thread", id: n.ref.t.id, name: n.ref.t.name },
  });
  if (got.kind === "one") return one(make(got.item), world);
  if (got.kind === "many") return pickOf(got.items, make, world, name);
  const what = kind === "thread" ? "thread" : kind === "project" ? "project" : "project or thread";
  return missing(`No ${what} matches ${quoteOf(name)}.`);
}

function navigateSettings(said: string, world: World): Intent {
  // "settings for leads", "settings about my phone".
  const words = said.replace(/^(?:for|on|about|in|of)\s+/, "");
  if (!words) return one({ kind: "navigate", to: { kind: "settings" } }, world);
  const tab = world.settingsTabs.find((t) => low(t) === words) ?? world.settingsTabs.find((t) => low(t).startsWith(words));
  if (tab) return one({ kind: "navigate", to: { kind: "settings", tab } }, world);
  let best: SettingEntry | null = null;
  let bestScore = 0;
  for (const e of world.settings) {
    if (e.shortcut) continue;
    const score = scoreSetting(words, e);
    if (score > bestScore) [best, bestScore] = [e, score];
  }
  if (!best) return missing(`No setting matches ${quoteOf(words)}.`);
  return one({ kind: "navigate", to: { kind: "settings", tab: best.tab, row: best.id } }, world);
}

/** Where to split "<name> to <text>": at the first " to ", " that " or ":"
 *  whose left part names one of `items` exactly; else the first whose left
 *  part names any. Left to right, so "Go to page to run it" splits after "page". */
function splitAt(rest: string, names: (left: string) => "exact" | "some" | null): { left: string; right: string } | null {
  const cuts: { at: number; len: number }[] = [];
  for (const m of rest.matchAll(/\s+(?:to|that)\s+|\s*:\s*/gi)) cuts.push({ at: m.index, len: m[0].length });
  const parts = cuts.map((c) => ({ left: rest.slice(0, c.at).trim(), right: rest.slice(c.at + c.len).trim() })).filter((p) => p.left);
  return parts.find((p) => names(p.left) === "exact") ?? parts.find((p) => names(p.left) !== null) ?? parts[0] ?? null;
}

function sendTo(rest: string, world: World): Intent {
  const threads = named(world, ["thread"]);
  const cut = splitAt(rest, (left) => {
    const { name, whole } = nameOf(left);
    if (isThis(name)) return "exact";
    if (threads.some((t) => plain(t.name) === plain(name) || plain(t.name) === plain(whole))) return "exact";
    return find(name, threads).kind === "none" ? null : "some";
  });
  if (!cut) return NONE;
  if (!cut.right) return missing(`Say what to tell it: “tell ${cut.left} to …”`);
  const text = cut.right;
  return onThread(cut.left, world, (t) => ({ kind: "sendToThread", thread: t.id, threadName: t.name, text, busy: t.busy }));
}

function startTask(rest: string, world: World): Intent {
  const m = /^(?:in|for|on)\s+(.+)$/i.exec(rest);
  if (!m) return missing("Say which project: “start a task in garden to …”");
  const projects = named(world, ["project"]);
  const cut = splitAt(m[1], (left) => {
    const { name } = nameOf(left);
    if (projects.some((p) => plain(p.name) === plain(name))) return "exact";
    return find(name, projects).kind === "none" ? null : "some";
  });
  if (!cut) return missing(`Say what the task is: “start a task in ${nameOf(m[1]).name} to …”`);
  const { name } = nameOf(cut.left);
  if (!cut.right) return missing(`Say what the task is: “start a task in ${name} to …”`);
  return startIn(name, cut.right, world);
}

function startIn(name: string, brief: string, world: World): Intent {
  const got = find(name, named(world, ["project"]));
  const make = (n: Named): Action => {
    const p = (n.ref as { kind: "project"; p: WorldProject }).p;
    return { kind: "startTask", project: p.id, projectName: p.name, brief };
  };
  if (got.kind === "one") return one(make(got.item), world);
  if (got.kind === "many") return pickOf(got.items, make, world, name);
  return missing(`No project matches ${quoteOf(name)}.`);
}

/** "2 A", "2A", "B", "two a": one answer each, or null when one isn't. */
function readAnswers(rest: string): Answer[] | null {
  const words = rest.replace(/\b(one|two|three|four|five|six|seven|eight|nine)\b/gi, (w) => NUMBER_WORDS[w.toLowerCase()]);
  const items = words.split(/\s*(?:,|;|\band\b)\s*/i).filter(Boolean);
  if (!items.length) return null;
  const out: Answer[] = [];
  for (const item of items) {
    const m = /^(?:(\d+)\s*[.:)]?\s*)?([a-z])$/i.exec(item.trim());
    if (!m) return null;
    out.push({ n: m[1] ? Number(m[1]) : null, letter: m[2].toUpperCase() });
  }
  return out;
}

/** Answers to the open thread's decision. */
function answerOpen(answers: Answer[], world: World): Intent {
  const t = world.threads.find((x) => x.id === world.openThread);
  if (!t) return missing(NO_OPEN);
  return one({ kind: "answerDecision", thread: t.id, threadName: t.name, answers }, world);
}

/** Going somewhere: the one verb that does nothing but move the screen. */
export const GO = /^(?:open|go to|goto|show me|show|switch to|take me to|jump to)\b,?\s*(.*)$/i;

const VERBS: { re: RegExp; read: (rest: string, world: World) => Intent }[] = [
  {
    re: /^(?:answer|pick|choose|option|go with)\b,?\s*(.*)$/i,
    read: (rest, world) => {
      const answers = readAnswers(rest);
      return answers ? answerOpen(answers, world) : NONE;
    },
  },
  {
    re: /^mark\b,?\s*(.*?)\s*\b(?:as\s+)?(?:done|finished|complete)$/i,
    read: (rest, world) => onThread(rest, world, (t) => ({ kind: "markDone", thread: t.id, threadName: t.name })),
  },
  { re: /^archive\b,?\s*(.*)$/i, read: (rest, world) => onThread(rest, world, (t) => ({ kind: "archive", thread: t.id, threadName: t.name })) },
  { re: /^(?:start|begin|create|make|new)\s+(?:a\s+)?(?:new\s+)?task\b,?\s*(.*)$/i, read: startTask },
  { re: /^(?:tell|ask|send|message)\b,?\s*(.+)$/i, read: sendTo },
  { re: GO, read: navigate },
];

/** What `text` asks the app to do, against `world`: nothing (not a
 *  command), one action, up to 3 candidates, or a verb whose target isn't
 *  there, with the line saying so. */
export function parseIntent(text: string, world: World): Intent {
  const said = cleanSaid(text);
  for (const v of VERBS) {
    const m = v.re.exec(said);
    if (m) return v.read(m[1].trim(), world);
  }
  return NONE;
}

/** The names a reading gives, put through the same finding, candidates and
 *  confirm as said words: how the local model's tool calls (S143,
 *  intentModel.ts) become rows. A name that matches nothing gives `missing`. */
export const resolveNamed = {
  navigate: (target: string, world: World): Intent => navigate(cleanSaid(target), world),
  startTask: (project: string, brief: string, world: World): Intent =>
    brief.trim() ? startIn(nameOf(cleanSaid(project)).name, brief.trim(), world) : missing("No task to start."),
  sendToThread: (thread: string, text: string, world: World): Intent =>
    text.trim() ? onThread(cleanSaid(thread), world, (t) => ({ kind: "sendToThread", thread: t.id, threadName: t.name, text: text.trim(), busy: t.busy })) : missing("No message to send."),
  markDone: (thread: string, world: World): Intent => onThread(cleanSaid(thread), world, (t) => ({ kind: "markDone", thread: t.id, threadName: t.name })),
  archive: (thread: string, world: World): Intent => onThread(cleanSaid(thread), world, (t) => ({ kind: "archive", thread: t.id, threadName: t.name })),
  answer: (answers: Answer[], world: World): Intent => (answers.length ? answerOpen(answers, world) : missing("No answer given.")),
};

// ---- Answering a decision ----

/** A decision as the open thread asks it now (replycard.ts's Ask). */
export interface AskNow {
  n: number;
  options: { letter: string; label: string }[];
}

/** An answer checked against the decisions open now: what to send and the
 *  row's words, or why it can't go. */
export function checkAnswer(
  action: Extract<Action, { kind: "answerDecision" }>,
  asks: readonly AskNow[] | null,
): { ok: true; picks: Record<number, string>; line: string } | { ok: false; line: string } {
  const who = action.threadName;
  if (!asks?.length) return { ok: false, line: `${who} isn't asking anything now.` };
  const numbers = asks.map((a) => a.n);
  const picks: Record<number, string> = {};
  const said: string[] = [];
  for (const { n, letter } of action.answers) {
    if (n === null && asks.length > 1) return { ok: false, line: `Which decision? ${who} asks ${andList(numbers)}: say “answer ${numbers[0]} ${letter}”.` };
    const ask = n === null ? asks[0] : asks.find((a) => a.n === n);
    if (!ask) return { ok: false, line: `${who} has no decision ${n}; it asks ${andList(numbers)}.` };
    const letters = ask.options.map((o) => o.letter);
    const option = ask.options.find((o) => o.letter === letter);
    if (!option) {
      const has = letters.length ? `has ${andList(letters)}` : "has no lettered options";
      return { ok: false, line: `Decision ${ask.n} ${has}, not ${letter}.` };
    }
    picks[ask.n] = letter;
    said.push(`${ask.n} ${letter} · ${option.label}`);
  }
  return { ok: true, picks, line: `Answer ${who}: ${said.join(", ")}` };
}

// ---- Confirming ----

/** What a key does to a row that waits for a second Enter: the first Enter
 *  arms it, the second runs it, and typing or Esc disarms it (Esc then
 *  says it was taken, so ⌘K stays open). A row that doesn't wait runs on
 *  the first Enter. */
export function confirmStep(
  armed: boolean,
  key: "enter" | "type" | "escape",
  confirm: boolean,
): { armed: boolean; run: boolean; handled: boolean } {
  if (key === "type") return { armed: false, run: false, handled: false };
  if (key === "escape") return { armed: false, run: false, handled: armed };
  if (!confirm) return { armed: false, run: true, handled: true };
  return armed ? { armed: false, run: true, handled: true } : { armed: true, run: false, handled: true };
}

/** The armed row's words: "Archive Old docs? ↩ to confirm · Esc to cancel". */
export function armedLine(action: Action): string {
  return action.kind === "archive" ? `Archive ${action.threadName}? ↩ to confirm · Esc to cancel` : "↩ to confirm · Esc to cancel";
}
