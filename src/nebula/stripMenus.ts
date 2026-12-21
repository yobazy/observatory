// The menus the strip under the reply box opens (StripMenus.tsx): a thread's
// permission mode and its model and effort, each choice with a line saying
// what it does and a number key, and what picking one does to the thread.
// The model menu is short: a row a model with a few words beside it, then
// the efforts as one scale, weakest first.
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
// Other CLIs aren't installed where this was built, so their model and
// effort change Settings › Agents (nebula's launch settings) instead.
// - Another CLI's models can't reach a thread at all. Under the rest, the
//   menu lists the agents it can continue in: a new thread in the same
//   checkout that's handed this one's conversation (continueThread.ts).
import { LAUNCH } from "./launch.ts";
import { KIND_LABEL, HARNESSES, settingsStem } from "./harnesses.ts";
import { PERMISSION_CHOICES, PERMISSION_LINES } from "./settingsPages.ts";
import type { PermissionLevel } from "./cards.ts";
import type { ContinueChoice } from "./continuation.ts";
import type { AgentKind } from "./types";

/** What a row says when picking it can't reach the running thread. */
export const NEW_THREADS = "Applies to new threads in this project";

/** The model menu's footer. */
export const REREAD = "Switching model re-reads the whole thread.";
export const SAVED_DEFAULT = "Claude Code keeps your pick as its new default.";
/** Said when the footer is pointed at. */
export const KEEP_DEFAULT = "A re-read uses more of your plan. To keep your default, start a new thread on this model instead.";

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

/** Claude Code's `--model` and `/model` aliases, as its picker offers them. */
export const CLAUDE_MODELS = [
  { id: "opus", label: "Opus", line: "Complex and everyday work" },
  { id: "fable", label: "Fable", line: "Hardest problems, costs the most" },
  { id: "sonnet", label: "Sonnet", line: "Quicker and cheaper" },
  { id: "haiku", label: "Haiku", line: "Fastest, for quick answers" },
] as const;

const EFFORT_LINES: Record<string, string> = {
  off: "No extra thinking.",
  minimal: "Barely thinks first. Fastest.",
  low: "Quick, with little thinking.",
  medium: "Balanced thinking and speed.",
  high: "Thinks longer on the harder steps.",
  xhigh: "Deeper still, just under the most.",
  max: "The deepest and slowest.",
};

function effortLine(kind: AgentKind, level: string): string {
  const line = EFFORT_LINES[level] ?? "";
  return kind === "claude" && level === "max" ? `${line} This session only.` : line;
}

/** A level as the scale says it: "xhigh" → "XHigh". */
export function effortLabel(level: string): string {
  return level === "xhigh" ? "XHigh" : level.charAt(0).toUpperCase() + level.slice(1);
}

/** Said under the scale when the thread was started on no effort of its own. */
export const OWN_EFFORT = "On the CLI's own default.";

const FAMILY = /opus|sonnet|haiku|fable/i;

/** The alias a model id belongs to: "claude-opus-5-5" and "opus[1m]" → "opus". */
export function familyOf(model: string | null | undefined): string | null {
  return FAMILY.exec(model ?? "")?.[0].toLowerCase() ?? null;
}

export interface ModelMenu {
  /** Picking a row sends the CLI's own command to this thread. */
  live: boolean;
  models: MenuRow[];
  efforts: MenuRow[];
  footer: string[];
  /** Said when the footer is pointed at. */
  hint: string | null;
}

/** The model menu for a thread of `kind` on `model` (the log's `ran` when
 *  there is one) at `effort`, or null when there's nothing to pick: a CLI
 *  that takes neither, or one nebula doesn't launch with them. Number keys
 *  run on from the models into the efforts. */
export function modelMenu(i: { kind: AgentKind; model: string | null; effort: string | null; ran?: string | null }): ModelMenu | null {
  const spec = LAUNCH[i.kind];
  const live = i.kind === "claude";
  const settable = HARNESSES.includes(i.kind);
  const note = live ? null : `Applies to new ${KIND_LABEL[i.kind]} threads`;
  const family = familyOf(i.ran) ?? familyOf(i.model);
  const models: MenuRow[] = live
    ? CLAUDE_MODELS.map((m, n) => ({ id: m.id, key: String(n + 1), label: m.label, line: m.line, current: m.id === family, note }))
    : [];
  const efforts: MenuRow[] =
    live || (settable && spec.nebula.effort)
      ? spec.efforts.map((e, n) => ({
          id: e,
          key: String(models.length + n + 1),
          label: effortLabel(e),
          line: effortLine(i.kind, e),
          current: e === i.effort,
          note,
        }))
      : [];
  if (!models.length && !efforts.length) return null;
  // Said once under the menu, not on every row.
  return { live, models, efforts, footer: live ? [REREAD, SAVED_DEFAULT] : note ? [note] : [], hint: live ? KEEP_DEFAULT : null };
}

/** The heading over the agents a thread can continue in. */
export const ELSEWHERE = "Continue in another agent";

/** The agents a thread can continue in (continuation.ts), as rows after the
 *  model menu's own, which have used the digits up. */
export function agentRows(choices: ContinueChoice[]): MenuRow<AgentKind>[] {
  return choices.map((c) => ({
    id: c.kind,
    key: "",
    label: KIND_LABEL[c.kind],
    line: c.unavailable ?? "New thread, same checkout",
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
}

/** What to type into a running thread of `kind` for `c`, or null when its
 *  CLI has no command for it here (then settingFor() is what changes).
 *  Only values from the menu: nothing else is typed into a terminal. */
export function switchCommand(kind: AgentKind, c: Change): string | null {
  if (kind !== "claude") return null;
  if (c.what === "model") return CLAUDE_MODELS.some((m) => m.id === c.value) ? `/model ${c.value}` : null;
  return LAUNCH.claude.efforts.includes(c.value) ? `/effort ${c.value}` : null;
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

/** The model and effort the strip says after a switch. nebula keeps what the
 *  thread was started with, so the switch's stand in for those; the log's
 *  model wins once it shows a request made since (`ranAt`), as it names the
 *  version that really ran. */
export function afterSwitch(
  i: { model: string | null; effort: string | null; ran: string | null; ranAt: number | null },
  s: Switched | undefined,
): { model: string | null; effort: string | null; ran: string | null } {
  if (!s) return { model: i.model, effort: i.effort, ran: i.ran };
  const before = s.model !== undefined && (i.ranAt === null || i.ranAt < s.at);
  return { model: s.model ?? i.model, effort: s.effort ?? i.effort, ran: before ? null : i.ran };
}
