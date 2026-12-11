// Quick commands: named snippets you send to the thread you're on, from ⌘K,
// the Quick button above its terminal, or the one beside the Read view's
// reply box. Each is a prompt to the agent ("! cmd" included, which Claude
// Code runs as a shell command) or text typed into the terminal, Enter
// pressed or not. Kept in the desktop prefs, for every project or for one
// (by its repo path, as the other per-project prefs are). Pure, so its tests
// run under Node; quickRun.ts sends them.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/shared/terminal/quick-commands/terminal-quick-commands.ts

export type QuickKind = "prompt" | "terminal";

export interface QuickCommand {
  id: string;
  name: string;
  kind: QuickKind;
  text: string;
  /** Terminal text only: press Enter after typing it. On unless false. */
  enter?: boolean;
  /** The project it's for, by repo path; unset is every project. */
  project?: string;
}

export interface QuickPrefs {
  /** In the order they're listed. Unset is the two examples (QUICK_SEEDS);
   *  an empty list is none, once you've deleted them. */
  quickCommands?: QuickCommand[];
}

export const QUICK_SEEDS: readonly QuickCommand[] = [
  { id: "seed-tests", name: "Run the tests and fix what fails", kind: "prompt", text: "Run the tests and fix what fails." },
  { id: "seed-git-status", name: "Git status", kind: "prompt", text: "! git status" },
];

export const MAX_NAME = 80;
export const MAX_TEXT = 8000;

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A name for a command saved without one: its text's first line, cut short. */
export function nameFrom(text: string): string {
  const line = text.trim().split(/\r?\n/)[0]?.trim() ?? "";
  return line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line;
}

/** The saved list as this build reads it: the examples when nothing's saved,
 *  anything malformed (a hand-edited desktop.json) dropped, every id once. */
export function quickCommands(prefs: QuickPrefs): QuickCommand[] {
  const raw = prefs.quickCommands;
  if (!Array.isArray(raw)) return QUICK_SEEDS.map((c) => ({ ...c }));
  const out: QuickCommand[] = [];
  const seen = new Set<string>();
  for (const item of raw as unknown[]) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const text = str(r.text).replace(/\s+$/, "").slice(0, MAX_TEXT);
    if (!text.trim()) continue;
    const base = str(r.id).trim() || `quick-${out.length + 1}`;
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}-${n}`;
    seen.add(id);
    const kind: QuickKind = r.kind === "terminal" ? "terminal" : "prompt";
    const cmd: QuickCommand = { id, name: (str(r.name).trim() || nameFrom(text)).slice(0, MAX_NAME), kind, text };
    if (kind === "terminal") cmd.enter = r.enter !== false;
    const project = str(r.project).trim();
    if (project) cmd.project = project;
    out.push(cmd);
  }
  return out;
}

/** A new id, not one of `list`'s. */
export function newQuickId(list: readonly QuickCommand[], now = Date.now()): string {
  let id = `quick-${now.toString(36)}`;
  for (let n = 2; list.some((c) => c.id === id); n++) id = `quick-${now.toString(36)}-${n}`;
  return id;
}

/** `cmd` tidied for saving, or why it can't be saved yet. */
export function finishQuick(cmd: QuickCommand): QuickCommand | string {
  const text = cmd.text.replace(/\s+$/, "");
  if (!text.trim()) return cmd.kind === "prompt" ? "Write the prompt to send." : "Write what to type.";
  if (text.length > MAX_TEXT) return `Keep it under ${MAX_TEXT} characters.`;
  const out: QuickCommand = { id: cmd.id, name: (cmd.name.trim() || nameFrom(text)).slice(0, MAX_NAME), kind: cmd.kind, text };
  if (cmd.kind === "terminal") out.enter = cmd.enter !== false;
  if (cmd.project) out.project = cmd.project;
  return out;
}

/** The list with `cmd` in place of the one with its id, or added at the end. */
export function upsertQuick(list: readonly QuickCommand[], cmd: QuickCommand): QuickCommand[] {
  const i = list.findIndex((c) => c.id === cmd.id);
  return i < 0 ? [...list, cmd] : list.map((c, j) => (j === i ? cmd : c));
}

export function removeQuick(list: readonly QuickCommand[], id: string): QuickCommand[] {
  return list.filter((c) => c.id !== id);
}

/** The list with `id` moved `by` places (−1 up, 1 down), kept inside it. */
export function moveQuick(list: readonly QuickCommand[], id: string, by: number): QuickCommand[] {
  const from = list.findIndex((c) => c.id === id);
  if (from < 0) return [...list];
  const to = Math.max(0, Math.min(list.length - 1, from + by));
  const out = [...list];
  const [it] = out.splice(from, 1);
  out.splice(to, 0, it);
  return out;
}

/** What a thread can be sent: an agent thread takes both kinds, a plain
 *  shell only terminal text (there's no agent to read a prompt). */
export type QuickSession = "agent" | "shell";

/** The commands offered on a thread in project `repo` (null when it's in
 *  none), split as its menu shows them: that project's own first, then the
 *  ones for every project, each in the saved order. */
export function quickFor(
  list: readonly QuickCommand[],
  repo: string | null,
  session: QuickSession,
): { project: QuickCommand[]; every: QuickCommand[] } {
  const fits = (c: QuickCommand) => session === "agent" || c.kind === "terminal";
  return {
    project: repo ? list.filter((c) => c.project === repo && fits(c)) : [],
    every: list.filter((c) => !c.project && fits(c)),
  };
}

/** Where a quick command goes:
 *  - `send`: through the queue (queue.ts), typed in now or when the turn ends;
 *  - `type`: straight into the terminal, Enter pressed when `enter`;
 *  - `draft`: into the Read view's reply box, to finish and send yourself;
 *  - `none`: nowhere, with why. */
export type QuickRoute = { to: "send" } | { to: "type"; enter: boolean } | { to: "draft" } | { to: "none"; why: string };

export function quickRoute(
  cmd: Pick<QuickCommand, "kind" | "enter">,
  on: { session: QuickSession; reading: boolean; alive: boolean; waiting: boolean; canRead: boolean },
): QuickRoute {
  const enter = cmd.kind === "prompt" || cmd.enter !== false;
  if (on.session === "shell") {
    return cmd.kind === "prompt" ? { to: "none", why: "A prompt needs an agent thread, and this is a shell." } : { to: "type", enter };
  }
  // Pressing Enter on it makes it a prompt the agent reads: the queue holds
  // it while the agent is mid-turn or waiting on you, and wakes one asleep.
  if (enter) return { to: "send" };
  // Left unsent: in the reply box when that's on screen, or when typing into
  // the terminal would wake it or land on a question's menu.
  if (on.reading) return { to: "draft" };
  if (on.alive && !on.waiting) return { to: "type", enter: false };
  return on.canRead ? { to: "draft" } : { to: "none", why: "It's asleep or waiting on you. Open its terminal and try again." };
}

/** One line on what a command does, for menus and ⌘K. */
export function quickDetail(cmd: QuickCommand): string {
  const line = cmd.text.trim().split(/\r?\n/)[0] ?? "";
  const more = cmd.text.trim().includes("\n") ? " …" : "";
  if (cmd.kind === "prompt") return `${line}${more}`;
  return `${cmd.enter === false ? "Type" : "Run"}: ${line}${more}`;
}
