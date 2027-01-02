// The menus the strip under the reply box opens (StripMenus.tsx): a thread's
// permission mode and its model and effort, each choice with a line saying
// what it does and a number key, and what picking one does to the thread.
// The model menu lists the versions the CLI has, searchable, with the older
// ones folded, then the efforts the thread's model takes as one scale.
// Kept free of the app so its tests run under plain Node.
//
// What reaches a running thread, checked against Claude Code 2.1.347:
// - `/model <alias>` and `/effort <level>` typed at its prompt switch it at
//   once ("Set model to Sonnet 5.5"). Claude Code also saves either as its
//   default for new sessions, except `max` effort, which is this session's only.
// - The mode is the project's (cards.ts), not the thread's: Claude Code has
//   no command for it. Ask me and Reviewer approves work through the app's
//   hooks, which read the project's level at every tool call, and Claude
//   Code picks up hooks added to its settings while it runs. Run free starts
//   a thread in bypass mode, which only a new start gives it.
// - Codex (0.180) takes both on one line, `/model <id> --reasoning=<level>`,
//   or either alone, "for this session only". A model picked without a level
//   goes to that model's own, so the thread's is sent along. A Codex that
//   won't switch says why, and so does the app.
// - The rest have no command here that takes a value, so theirs change
//   Settings › Agents (nebula's launch settings) instead.
// - Another CLI's models can't reach a thread at all. Under the rest, the
//   menu lists the agents it can continue in: a new thread in the same
//   checkout that's handed this one's conversation (continueThread.ts).
import { LAUNCH } from "./launch.ts";
import { currentModel, fallbackModels, matchesModel, type ModelOption } from "./modelCatalog.ts";
import { KIND_LABEL, HARNESSES, settingsStem } from "./harnesses.ts";
import { PERMISSION_CHOICES, PERMISSION_LINES } from "./settingsPages.ts";
import type { PermissionLevel } from "./cards.ts";
import type { ContinueChoice } from "./continuation.ts";
import type { AgentKind } from "./types";

/** What a row says when picking it can't reach the running thread. */
export const NEW_THREADS = "Applies to new threads in this project";

/** The model menu's footer. */
export const REREAD = "A new model re-reads the thread.";
export const SAVED_DEFAULT = "Picks set your default.";
/** The same for Codex, which keeps a pick to the session. */
export const THREAD_ONLY = "Picks change this thread only.";
/** Said when the footer is pointed at. */
export const KEEP_DEFAULT = "A re-read uses more of your plan. Claude Code saves a pick as its default for new threads: to keep yours, start a new thread on this model instead.";

/** Past this much of its context used, a model switch asks first. */
export const CONFIRM_PCT = 50;

export interface MenuRow<T extends string = string> {
  id: T;
  /** The digit that picks it while the menu is open; "" for none. */
  key: string;
  label: string;
  /** What it does, in one line. */
  line: string;
  current: boolean;
  /** Said under the line when it won't reach this running thread. */
  note: string | null;
  /** Run free: said in the error colour. */
  free?: boolean;
  /** It can't be picked right now; its line says why. */
  off?: boolean;
  /** An older model, kept behind "More models". */
  older?: boolean;
}

/** The mode menu: the project's three levels. A Claude thread follows a
 *  change at its next tool call, except into Run free (bypass mode starts
 *  with the thread); other CLIs don't use these levels at all. */
export function modeRows(kind: AgentKind, level: PermissionLevel): MenuRow<PermissionLevel>[] {
  return PERMISSION_CHOICES.map((c, i) => ({
    id: c.id,
    key: String(i + 1),
    label: c.label,
    line: PERMISSION_LINES[c.id],
    current: c.id === level,
    note: c.id === level ? null : kind !== "claude" ? "Applies to Claude threads in this project" : c.id === "free" ? NEW_THREADS : null,
    ...(c.id === "free" ? { free: true } : {}),
  }));
}

const EFFORT_LINES: Record<string, string> = {
  off: "No extra thinking.",
  minimal: "Barely thinks first. Fastest.",
  low: "Quick, with little thinking.",
  medium: "Balanced thinking and speed.",
  high: "Thinks longer on the harder steps.",
  xhigh: "Deeper still, just under the most.",
  max: "The deepest and slowest.",
  ultra: "The deepest, and hands parts to other agents.",
  persistent: "Keeps working on long-running tasks.",
};

function effortLine(kind: AgentKind, level: string): string {
  const line = EFFORT_LINES[level] ?? "";
  return kind === "claude" && level === "max" ? `${line} This session only.` : line;
}

/** A level as the scale says it: "xhigh" → "XHigh". */
export function effortLabel(level: string): string {
  return level === "xhigh" ? "XHigh" : level.charAt(0).toUpperCase() + level.slice(1);
}

/** Said beside the scale's heading when the thread was started on no effort of its own. */
export const OWN_EFFORT = "On the CLI's own default.";

export interface ModelMenu {
  /** Picking a row sends the CLI's own command to this thread. */
  live: boolean;
  models: MenuRow[];
  efforts: MenuRow[];
  /** Said where the scale would be, for a model with no effort levels. */
  noEffort: string | null;
  footer: string[];
  /** Said when the footer is pointed at. */
  hint: string | null;
}

/** The model menu for a thread of `kind` on `model` (the log's `ran` when
 *  there is one) at `effort`, or null when there's nothing to pick: a CLI
 *  that takes neither, or one nebula doesn't launch with them. `offered` is
 *  what the CLI says it has (modelCatalog.ts); the efforts are the ones the
 *  thread's model takes. */
export function modelMenu(i: { kind: AgentKind; model: string | null; effort: string | null; ran?: string | null; offered?: readonly ModelOption[] }): ModelMenu | null {
  const spec = LAUNCH[i.kind];
  const live = i.kind === "claude" || i.kind === "codex";
  const settable = live || HARNESSES.includes(i.kind);
  const note = live ? null : `Applies to new ${KIND_LABEL[i.kind]} threads`;
  const offered = settable ? (i.offered ?? fallbackModels(i.kind)) : [];
  const on = currentModel(offered, i.ran, i.model);
  const models: MenuRow[] = offered.map((m) => ({ id: m.id, key: "", label: m.name, line: m.line, current: m === on, note, ...(m.older ? { older: true } : {}) }));
  // On the CLI's own default, its first model's levels: what it recommends.
  const levels = (i.ran || i.model ? on : offered[0])?.efforts ?? spec.efforts;
  const efforts: MenuRow[] =
    settable && spec.nebula.effort
      ? levels.map((e) => ({ id: e, key: "", label: effortLabel(e), line: `${on?.defaultEffort === e ? "Its default. " : ""}${effortLine(i.kind, e)}`, current: e === i.effort, note }))
      : [];
  if (!models.length && !efforts.length) return null;
  // Said once under the menu, not on every row.
  return {
    live,
    models,
    efforts,
    noEffort: on && !levels.length ? `${on.name} has no effort levels.` : null,
    footer: live ? [REREAD, i.kind === "codex" ? THREAD_ONLY : SAVED_DEFAULT] : note ? [note] : [],
    hint: i.kind === "claude" ? KEEP_DEFAULT : null,
  };
}

/** A group's rows as listed: all that match `query`; else the latest and the
 *  one in use, with the older ones under them once `open`. `more` is how many
 *  older ones there are to fold. */
export function listedRows<R extends MenuRow>(rows: readonly R[], query: string, open: boolean): { rows: R[]; older: R[]; more: number } {
  if (query.trim()) return { rows: rows.filter((r) => matchesModel(r, query.trim())), older: [], more: 0 };
  const older = rows.filter((r) => r.older && !r.current);
  return { rows: rows.filter((r) => !r.older || r.current), older: open ? older : [], more: older.length };
}

/** The heading over the agents a thread can continue in. */
export const ELSEWHERE = "Continue in another agent";
/** Said across from it: what picking any of them does. */
export const SAME_CHECKOUT = "New thread, same checkout";

/** The agents a thread can continue in (continuation.ts), as rows after the
 *  model menu's own, which have used the digits up. */
export function agentRows(choices: ContinueChoice[]): MenuRow<AgentKind>[] {
  return choices.map((c) => ({
    id: c.kind,
    key: "",
    label: KIND_LABEL[c.kind],
    line: c.unavailable ?? "",
    current: false,
    note: null,
    ...(c.unavailable ? { off: true } : {}),
  }));
}

/** The question picking one of them asks first. */
export function continueWords(thread: string, kind: AgentKind, working: boolean): { title: string; body: string; yes: string } {
  const still = working ? " It still shows as working, so stop it first if both could change the same files." : "";
  return {
    title: `Continue ${thread} in ${KIND_LABEL[kind]}?`,
    body: `A new thread starts in the same checkout with this one's last turns and where its whole transcript is. This one stays as it is.${still}`,
    yes: "Continue",
  };
}

/** Where the highlight goes for an arrow key. `groups` is each group's row
 *  count in order, and whether it's a scale: ↑↓ step through rows and treat
 *  a scale as one stop (landing on `current`, its ticked level, else its
 *  first), and ←→ step along a scale without leaving it. */
export function moveHover(groups: { rows: number; scale?: boolean; current?: number }[], hover: number, key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"): number {
  const spans = groups.reduce<{ from: number; rows: number; scale: boolean; current: number }[]>((all, g) => {
    const from = all.length ? all[all.length - 1].from + all[all.length - 1].rows : 0;
    return g.rows ? [...all, { from, rows: g.rows, scale: !!g.scale, current: g.current ?? 0 }] : all;
  }, []);
  const at = spans.findIndex((g) => hover >= g.from && hover < g.from + g.rows);
  if (at < 0) return hover;
  const g = spans[at];
  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (!g.scale) return hover;
    return Math.max(g.from, Math.min(g.from + g.rows - 1, hover + (key === "ArrowRight" ? 1 : -1)));
  }
  const down = key === "ArrowDown";
  if (!g.scale && (down ? hover + 1 < g.from + g.rows : hover - 1 >= g.from)) return hover + (down ? 1 : -1);
  if (spans.length === 1 && g.scale) return hover;
  const to = spans[(at + (down ? 1 : spans.length - 1)) % spans.length];
  return to.scale ? to.from + to.current : down ? to.from : to.from + to.rows - 1;
}

export interface Change {
  what: "model" | "effort";
  value: string;
  /** With a Codex model: the effort to keep, which it would drop. */
  effort?: string;
}

/** A model id with nothing in it a terminal would act on. */
const SAFE_ID = /^[a-z0-9][\w./:-]*(\[1m\])?$/i;
/** A Codex level: each model names its own, so there's no one list of them. */
const SAFE_LEVEL = /^[a-z]+$/;

/** What to type into a running thread of `kind` for `c`, or null when its
 *  CLI has no command for it here (then settingFor() is what changes).
 *  Only an id or a level: nothing else is typed into a terminal. */
export function switchCommand(kind: AgentKind, c: Change): string | null {
  if (kind === "codex") {
    const effort = c.what === "effort" ? c.value : c.effort;
    if (effort !== undefined && !SAFE_LEVEL.test(effort)) return null;
    if (c.what === "effort") return `/model --reasoning=${effort}`;
    return SAFE_ID.test(c.value) ? `/model ${c.value}${effort ? ` --reasoning=${effort}` : ""}` : null;
  }
  if (kind !== "claude") return null;
  if (c.what === "model") return SAFE_ID.test(c.value) ? `/model ${c.value}` : null;
  return LAUNCH.claude.efforts.includes(c.value) ? `/effort ${c.value}` : null;
}

const CODEX_SWITCH = /^\/model(?: ([a-z0-9]\S*))? --reasoning=([a-z]+)$/i;

/** The switch a prompt is, for one of the menu's own on its way to a thread
 *  ("/model opus", "/model gpt-6-luna --reasoning=low"); null for anything
 *  else. */
export function changeIn(text: string): Change | null {
  const x = CODEX_SWITCH.exec(text);
  if (x) return x[1] === undefined ? { what: "effort", value: x[2] } : { what: "model", value: x[1], effort: x[2] };
  const m = /^\/(model|effort) (\S+)$/.exec(text);
  const c: Change | null = m && { what: m[1] as Change["what"], value: m[2] };
  return c && switchCommand("claude", c) === text ? c : null;
}

/** The switches waiting in a thread's queue for its turn to end, the last of
 *  each: what it will be on. */
export function waitingSwitch(queue: readonly { text: string }[]): { model?: string; effort?: string } {
  const out: { model?: string; effort?: string } = {};
  for (const q of queue) {
    const c = changeIn(q.text);
    if (c) out[c.what] = c.value;
    if (c?.effort) out.effort = c.effort;
  }
  return out;
}

/** Only the last run of switches can change. A message ahead of them
 *  keeps the model and effort it was sent with, even if you switch back.
 *  A switch already being typed also stands. */
export function switchPlan(queue: readonly { id: string; text: string; sending?: boolean; editing?: string }[], choice: Change, back: boolean) {
  const replace: string[] = [];
  for (let i = queue.length - 1; i >= 0; i--) {
    const q = queue[i];
    const c = changeIn(q.text);
    if (!c || q.sending || q.editing) break;
    if (c.what === choice.what) replace.push(q.id);
  }
  const prior = waitingSwitch(queue.filter((q) => !replace.includes(q.id)));
  const value = prior[choice.what];
  const same = value === undefined ? back : value === choice.value;
  const stays = same && (!choice.effort || !prior.effort || choice.effort === prior.effort);
  return { replace, stays };
}

/** The menu's footer while one waits: for the turn, or for the switch
 *  before it to go through. */
export const waitingWords = (working: boolean) => (working ? "Switches when this turn ends." : "Switching…");

/** Claude Code's own "Switch model?" question, which it asks after `/model`
 *  in a thread with a history: the choice that goes ahead, or null when
 *  that isn't what's being asked. The menu has already said what it says. */
export function goAhead<C extends { label: string }>(screen: readonly string[], q: { choices: C[] } | null): C | null {
  const yes = q?.choices[0];
  return yes && /^Yes, switch to /.test(yes.label) && screen.some((l) => l.includes("Switch model?")) ? yes : null;
}

/** Whether Claude Code has answered the `/model` just typed: its result comes
 *  under that line. One from an earlier switch, higher up, doesn't count. */
export function switchAnswered(screen: readonly string[], command: string): boolean {
  const at = screen.map((l) => l.replace(/^[\s❯>]+/, "").trimEnd()).lastIndexOf(command);
  return at >= 0 && screen.slice(at + 1).some((l) => /^\s*⎿/.test(l));
}

/** What Codex said to the `/model` for `c`: that it switched, or why it
 *  won't. Null while its screen says neither. A refusal may be an older one
 *  until Codex has had time to answer. */
export function codexAnswer(screen: readonly string[], c: Change): { ok: boolean; why: string } | null {
  const at = screen.reduce((last, l, i) => (/^\s*(■|• Model changed to )/.test(l) ? i : last), -1);
  if (at < 0) return null;
  // Its wrapped lines are indented; whatever comes next isn't.
  const end = screen.findIndex((l, i) => i > at && !/^\s+\S/.test(l));
  const said = screen.slice(at, end < 0 ? undefined : end).map((l) => l.trim()).join(" ");
  if (said.startsWith("■")) return { ok: false, why: said.slice(1).trim() };
  const [model, effort] = said.replace("• Model changed to ", "").split(" ");
  const want = c.what === "effort" ? c.value : c.effort;
  return (c.what === "effort" || model === c.value) && (!want || effort === want) ? { ok: true, why: "" } : null;
}

/** nebula's launch setting that `c` changes instead, for new threads of `kind`. */
export function settingFor(kind: AgentKind, c: Change): { key: string; value: string } {
  return { key: `${settingsStem(kind)}_${c.what}`, value: c.value };
}

/** Whether picking `c` asks first: a model switch on a live thread whose
 *  context is more than half full, since it's all read again. */
export function needsConfirm(c: Change, live: boolean, pct: number | null): boolean {
  return live && c.what === "model" && pct !== null && pct > CONFIRM_PCT;
}

/** The question a model switch asks first. */
export function confirmWords(thread: string, label: string, pct: number): { title: string; body: string } {
  return {
    title: `Switch ${thread} to ${label}?`,
    body: `Its context is ${pct}% full. Switching re-reads all of it, which uses more of your plan.`,
  };
}

/** A model or effort switched by hand, at `at` (ms). */
export interface Switched {
  model?: string;
  effort?: string;
  at: number;
}

/** The model and effort the strip says. nebula keeps what the thread was
 *  started with; the log says what its newest request really ran on (`ran`,
 *  `ranEffort`), so that wins, except over a switch made since (`ranAt`). */
export function afterSwitch(
  i: { model: string | null; effort: string | null; ran: string | null; ranAt: number | null; ranEffort?: string | null },
  s: Switched | undefined,
): { model: string | null; effort: string | null; ran: string | null } {
  if (!s) return { model: i.model, effort: i.ranEffort ?? i.effort, ran: i.ran };
  const before = i.ranAt === null || i.ranAt < s.at;
  const effort = before ? (s.effort ?? i.ranEffort) : (i.ranEffort ?? s.effort);
  return { model: s.model ?? i.model, effort: effort ?? i.effort, ran: before && s.model !== undefined ? null : i.ran };
}
