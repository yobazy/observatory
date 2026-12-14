// Quick entry (S99): a small message box over any app, on a system-wide
// hotkey, that texts the assistant or starts a task in a project. This is
// the pure part, kept free of the app so its tests run under plain Node:
// the hotkey (recorded from a key press, written as macOS shows it, and
// which keys to register or drop when Settings change), the targets (⌘0 the
// assistant, ⌘1–9 the sidebar's projects, `@name` any project) and where a
// message goes. The window is QuickEntry.tsx; the main window's side, which
// does the sending, quickEntryBridge.ts.
//
// Until S97's assistant on pc lands, the assistant is the desktop's top lead.
// With none running, a message to it starts a task in the last project used.

/** Unset is this; "off" turns it off. In the global-shortcut plugin's syntax. */
export const QUICK_ENTRY_DEFAULT = "Control+Alt+Space";

export interface QuickEntryPrefs {
  /** The Quick entry hotkey, in the plugin's syntax, or "off". Unset is
   *  QUICK_ENTRY_DEFAULT. */
  quickEntry?: string;
}

// ---- the hotkey ----

/** What a key press says, as a KeyboardEvent has it. */
export interface KeyPress {
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** KeyboardEvent codes the plugin takes by another name, or as they are. */
const NAMED: Record<string, string> = {
  Space: "Space",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Comma: "Comma",
  Period: "Period",
  Slash: "Slash",
  Semicolon: "Semicolon",
  Quote: "Quote",
  BracketLeft: "BracketLeft",
  BracketRight: "BracketRight",
  Backslash: "Backslash",
  Backquote: "Backquote",
  Minus: "Minus",
  Equal: "Equal",
};

/** The plugin's name for a key, by the physical key pressed (so ⌥ changing
 *  the letter it types doesn't matter); null for one it can't take. */
function keyName(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1];
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1];
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return NAMED[code] ?? null;
}

export type Recorded = { hotkey: string } | { waiting: true } | { error: string };

/** A hotkey from a key press while Settings records one. A modifier alone
 *  is still waiting for its key; a key needs ⌃, ⌥ or ⌘ with it, since a
 *  plain key or ⇧ with one would be taken from typing in every app. */
export function hotkeyFromKeys(e: KeyPress): Recorded {
  if (/^(Alt|Control|Meta|Shift|OS)(Left|Right)?$/.test(e.code) || e.code === "CapsLock" || e.code === "Fn") return { waiting: true };
  const key = keyName(e.code);
  if (!key) return { error: "That key can't be a hotkey. Try a letter, a number, Space or an F key." };
  if (!e.ctrlKey && !e.altKey && !e.metaKey) return { error: "Hold ⌃, ⌥ or ⌘ with it, so it doesn't take that key from typing." };
  const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Command"].filter(Boolean);
  return { hotkey: [...mods, key].join("+") };
}

const MOD_MARKS: [RegExp, string][] = [
  [/^(control|ctrl)$/i, "⌃"],
  [/^(alt|option)$/i, "⌥"],
  [/^shift$/i, "⇧"],
  [/^(command|cmd|super|meta|commandorcontrol|cmdorctrl)$/i, "⌘"],
];
const MARK_ORDER = "⌃⌥⇧⌘";
const KEY_MARKS: Record<string, string> = { Up: "↑", Down: "↓", Left: "←", Right: "→", Enter: "↩", Tab: "⇥", Backspace: "⌫", Delete: "⌦", Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Backquote: "`", Minus: "-", Equal: "=" };

/** A hotkey as macOS writes it: "Control+Alt+Space" is ⌃⌥Space; "off" is Off. */
export function hotkeyLabel(hotkey: string): string {
  if (hotkey === "off") return "Off";
  const parts = hotkey.split("+").map((p) => p.trim());
  const key = parts.pop() ?? "";
  const marks = parts
    .map((p) => MOD_MARKS.find(([re]) => re.test(p))?.[1] ?? `${p}+`)
    .sort((a, b) => MARK_ORDER.indexOf(a) - MARK_ORDER.indexOf(b))
    .join("");
  return marks + (KEY_MARKS[key] ?? key);
}

export type HotkeyAction = "capture" | "entry";
export interface Binding {
  key: string;
  action: HotkeyAction;
}

/** Same hotkey, however it's written: "Alt+Space", "option+space". */
const same = (a: string, b: string) => hotkeyLabel(a).toLowerCase() === hotkeyLabel(b).toLowerCase();

/** The system-wide hotkeys Settings ask for: quick capture (a New task in
 *  the main window) and Quick entry. One that's off isn't there; when both
 *  are the same keys, Quick entry has them. */
export function wantedHotkeys(p: { quickCapture: string; quickEntry: string }): Binding[] {
  const out: Binding[] = [];
  if (p.quickEntry !== "off") out.push({ key: p.quickEntry, action: "entry" });
  if (p.quickCapture !== "off" && !out.some((b) => same(b.key, p.quickCapture))) out.push({ key: p.quickCapture, action: "capture" });
  return out;
}

/** What to do to go from the hotkeys registered to the ones wanted: drop
 *  each that's gone or now does something else, then register each that's
 *  new. Nothing for one that's unchanged, so it never blinks off. */
export function hotkeyPlan(registered: Binding[], wanted: Binding[]): { unregister: string[]; register: Binding[] } {
  const kept = (b: Binding, list: Binding[]) => list.some((o) => o.key === b.key && o.action === b.action);
  return {
    unregister: registered.filter((b) => !kept(b, wanted)).map((b) => b.key),
    register: wanted.filter((b) => !kept(b, registered)),
  };
}

// ---- targets ----

/** A project the box can send to: `key` is its ⌘ number (the sidebar's,
 *  1–9), null for one past nine, in a folded folder or hidden. */
export interface QuickProject {
  id: string;
  name: string;
  key: number | null;
}

/** What the main window tells the box when it opens. */
export interface QuickTargets {
  projects: QuickProject[];
  /** The assistant's name when one runs (until S97, the top lead); null when none does. */
  assistant: string | null;
  /** Where a message to the assistant starts a task when none runs: the last project used. */
  fallback: string | null;
}

export type Target = { kind: "assistant" } | { kind: "project"; id: string };

export const ASSISTANT: Target = { kind: "assistant" };

/** ⌘0 is the assistant, ⌘1–9 the project with that number; null for none. */
export function targetForDigit(digit: number, t: QuickTargets): Target | null {
  if (digit === 0) return ASSISTANT;
  const p = t.projects.find((x) => x.key === digit);
  return p ? { kind: "project", id: p.id } : null;
}

/** The target as its chip says it. */
export function targetLabel(target: Target, t: QuickTargets): string {
  if (target.kind === "assistant") return t.assistant ?? "Assistant";
  return t.projects.find((p) => p.id === target.id)?.name ?? "A project that's gone";
}

/** A target still there: a project removed since falls back to the assistant. */
export function liveTarget(target: Target, t: QuickTargets): Target {
  return target.kind === "project" && !t.projects.some((p) => p.id === target.id) ? ASSISTANT : target;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");

/** Projects for an `@` query, best first: the name itself, then names
 *  starting with it, then names holding it (spaces, - and _ ignored). */
export function matchProjects(query: string, projects: QuickProject[]): QuickProject[] {
  const q = norm(query);
  if (!q) return projects;
  const rank = (p: QuickProject) => {
    const n = norm(p.name);
    return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3;
  };
  return projects
    .map((p) => ({ p, r: rank(p) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r)
    .map((x) => x.p);
}

/** The `@query` being typed at the start of the box, before its space: what
 *  the box suggests projects for. Null when the text doesn't start with one. */
export function atQuery(text: string): string | null {
  const m = /^@(\S*)$/.exec(text);
  return m ? m[1] : null;
}

/** A leading `@project ` picks the project: the target and the text without
 *  it. Only when it names one project: the name itself, else the start of
 *  just one name, else (none starting so) part of just one; else the text
 *  is left as it is (an @ that's part of the message). */
export function takeAt(text: string, projects: QuickProject[]): { target: Target; text: string } | null {
  const m = /^@(\S+)\s+/.exec(text);
  if (!m) return null;
  const q = norm(m[1]);
  const exact = projects.filter((p) => norm(p.name) === q);
  const prefix = projects.filter((p) => norm(p.name).startsWith(q));
  const within = projects.filter((p) => norm(p.name).includes(q));
  const one = (list: QuickProject[]) => (list.length === 1 ? list[0] : null);
  const pick = exact.length ? one(exact) : prefix.length ? one(prefix) : one(within);
  return pick ? { target: { kind: "project", id: pick.id }, text: text.slice(m[0].length) } : null;
}

/** The last project used, for the assistant's stand-in: the one open in the
 *  main window, else the one Quick entry last started a task in, else the
 *  first in the list. */
export function fallbackProject(o: { selected: string | null; lastQuick: string | null; projects: { id: string }[] }): string | null {
  const known = (id: string | null) => (id && o.projects.some((p) => p.id === id) ? id : null);
  return known(o.selected) ?? known(o.lastQuick) ?? o.projects[0]?.id ?? null;
}

/** Where a message goes: the assistant's thread, or a new task in a
 *  project, and the line that says so under the box before it's sent. */
export type Route =
  | { to: "assistant"; line: string }
  | { to: "project"; id: string; line: string; fellBack: boolean }
  | { to: "nowhere"; line: string };

export function routeOf(target: Target, t: QuickTargets): Route {
  if (target.kind === "project") {
    const p = t.projects.find((x) => x.id === target.id);
    return p ? { to: "project", id: p.id, line: `Starts a task in ${p.name}.`, fellBack: false } : { to: "nowhere", line: "That project is gone. Pick another." };
  }
  if (t.assistant) return { to: "assistant", line: `Sends to ${t.assistant}.` };
  const p = t.projects.find((x) => x.id === t.fallback);
  return p
    ? { to: "project", id: p.id, line: `No assistant running: this starts a task in ${p.name}.`, fellBack: true }
    : { to: "nowhere", line: "No assistant is running and there's no project yet. Add one in Observatory." };
}

// ---- the box ----

export interface Draft {
  text: string;
  target: Target;
}

/** The draft after typing `text`: a leading `@project ` picks the project
 *  and leaves the box. */
export function typed(text: string, d: Draft, t: QuickTargets): Draft {
  const at = takeAt(text, t.projects);
  return at ? { text: at.text, target: at.target } : { ...d, text };
}

export type KeyAction =
  /** Send `text` along `route`; `open` shows the thread in the main window too. */
  | { do: "send"; text: string; route: Route; open: boolean }
  /** Hide the box, keeping the draft for next time. */
  | { do: "close"; keep: Draft }
  | { do: "draft"; draft: Draft };

/** What a key in the box does, or null to let it type. Enter sends and ⌘Enter
 *  sends and opens (⇧Enter is a new line), Esc closes keeping the draft,
 *  ⌘0–9 picks the target, and Tab finishes an `@` to its first project.
 *  ⌃ stands in for ⌘ off a Mac. */
export function keyAction(
  e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; isComposing?: boolean },
  d: Draft,
  t: QuickTargets,
): KeyAction | null {
  if (e.isComposing) return null;
  const cmd = e.metaKey || e.ctrlKey;
  if (e.key === "Escape") return { do: "close", keep: d };
  if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
    const text = d.text.trim();
    // An empty box sends nothing; neither does a half-typed @.
    if (!text || atQuery(text) !== null) return null;
    return { do: "send", text, route: routeOf(d.target, t), open: cmd };
  }
  if (cmd && !e.shiftKey && !e.altKey && /^[0-9]$/.test(e.key)) {
    const target = targetForDigit(Number(e.key), t);
    return target ? { do: "draft", draft: { ...d, target } } : null;
  }
  if (e.key === "Tab" && !e.shiftKey) {
    const q = atQuery(d.text);
    const first = q === null ? undefined : matchProjects(q, t.projects)[0];
    return first ? { do: "draft", draft: { text: "", target: { kind: "project", id: first.id } } } : null;
  }
  return null;
}

// ---- the draft, kept ----

/** Where the box keeps an unsent draft, so it's there after a restart too. */
export const DRAFT_KEY = "observatory.quickEntry.draft";
/** The project Quick entry last started a task in. */
export const LAST_KEY = "observatory.quickEntry.last";

/** A saved draft, or an empty one to the assistant when there's none to read. */
export function readDraft(raw: string | null): Draft {
  const empty: Draft = { text: "", target: ASSISTANT };
  if (!raw) return empty;
  try {
    const d = JSON.parse(raw) as Partial<Draft> | null;
    if (!d || typeof d.text !== "string") return empty;
    const t = d.target as Partial<Target> | undefined;
    const target: Target = t?.kind === "project" && typeof (t as { id?: unknown }).id === "string" ? { kind: "project", id: (t as { id: string }).id } : ASSISTANT;
    return { text: d.text, target };
  } catch {
    return empty;
  }
}

/** What the box sends the main window, and what comes back. */
export interface QuickSend {
  id: string;
  text: string;
  target: Target;
  /** ⌘Enter: open the thread in the main window too. */
  open: boolean;
}
export interface QuickResult {
  id: string;
  ok: boolean;
  /** What happened, in a line: "Sent to Lead", or why it couldn't. */
  note: string;
}
