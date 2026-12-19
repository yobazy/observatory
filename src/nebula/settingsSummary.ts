// The sentence each Settings page opens with (S134): how things stand there,
// in plain words, before the rows ("Notifications are on with chimes; quiet
// from 10 PM to 8 AM."). One per tab, each under 120 characters, read from
// the same prefs and nebula settings the rows show. Kept free of the app so
// its tests run under plain Node; SettingsSummary.tsx gathers the rest.
import type { DesktopPrefs } from "./theme";
import type { SettingsTab } from "./settingsRows";
import type { Cards } from "./cards";
import type { UpdateState } from "./updates";
import { lookOf } from "./palettes.ts";
import { termFont } from "./termfont.ts";
import { setLimit } from "./machineLoad.ts";
import { PERMISSIONS_DEFAULT, permissionOf, type PermissionLevel } from "./cards.ts";
import { careDefaultOf } from "./care.ts";
import { leadState } from "./lead.ts";
import { quickCommands } from "./quickCommands.ts";
import { machineList } from "./machines.ts";
import { HERE } from "./remote.ts";
import { daysWords, minutesOf, readPushPrefs } from "./pushPrefs.ts";
import { defaultDetail } from "./readDetail.ts";
import { clockWords as stripClock } from "./quietStrip.ts";
import { hotkeyLabel, QUICK_ENTRY_DEFAULT } from "./quickEntry.ts";
import { QUICK_CAPTURE_DEFAULT } from "./quickCapture.ts";
import { KIND_LABEL } from "./harnesses.ts";
import type { AgentKind } from "./types";
import type { N8nInstance, N8nSnapshot } from "./n8nTypes";
import { settingsLine as n8nLine } from "./n8n.ts";

/** What a sentence reads besides the desktop prefs. */
export interface SummaryState {
  /** nebula's settings, shared with the TUI; an unset key is its default. */
  settings: Record<string, unknown>;
  /** The projects in the list, by id, which is also their card's key. */
  projects: string[];
  /** How many of them Settings lists: the hidden ones are left out. */
  listed?: number;
  cards: Cards;
  agents: Record<string, { archived: boolean }>;
  update: UpdateState;
  /** The machine workflow metrics go to (metricsDesktop.ts metricsHub), or null for this one. */
  metricsHub: string | null;
  /** The labels of Experimental's switches that are on. */
  experimental: string[];
  /** This machine writes times on a 24-hour clock (quietStrip.ts clock24);
   *  12-hour when unset. */
  h24?: boolean;
  /** The n8n instance and its last read (n8nLoad.ts), with the time now. */
  n8n?: { instance: N8nInstance | null; snapshot: N8nSnapshot | null; now: number };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "a", "a and b", "a, b and c". */
function listWords(items: string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** "22:00" as "10 PM", "07:30" as "7:30 AM": the day strip's words for it
 *  (quietStrip.ts), so the sentence and the strip under it agree. */
export function clockWords(hhmm: string): string {
  return stripClock(minutesOf(hhmm) ?? 0, false);
}

/** As clockWords, or "22:00" on a 24-hour clock. */
const clockOn = (hhmm: string, h24: boolean | undefined) => (h24 ? stripClock(minutesOf(hhmm) ?? 0, true) : clockWords(hhmm));

/** A nebula setting, or its default when unset (settings.ts rows' `def`). */
const setting = (s: Record<string, unknown>, key: string, def: unknown) => (s[key] === undefined ? def : s[key]);

const MODE_WORDS: Record<string, string> = {
  system: "light or dark with the system",
  dark: "always dark",
  black: "always black",
  light: "always light",
};

function appearance(prefs: DesktopPrefs): string {
  const mode = MODE_WORDS[prefs.mode ?? "system"] ?? MODE_WORDS.system;
  return `${lookOf(prefs.look).label} theme, ${mode}; terminal text at ${termFont(prefs).size} pt.`;
}

const TIMEOUT_WORDS: Record<string, string> = { "1m": "a minute", "5m": "5 minutes", "15m": "15 minutes", "30m": "30 minutes", "1h": "an hour" };

function sessions(prefs: DesktopPrefs, s: SummaryState): string {
  const timeout = String(setting(s.settings, "session_idle_timeout", "5m"));
  const idle = timeout === "off" ? "Idle sessions keep running" : `Idle sessions stop after ${TIMEOUT_WORDS[timeout] ?? timeout}`;
  const close = prefs.autoCloseSafe !== false ? "safe threads close after a day" : "finished threads stay open";
  const trees = prefs.cleanup?.on === true ? "old worktrees remove themselves" : "worktrees stay until you remove them";
  return `${idle}; ${close}; ${trees}.`;
}

/** What Read view detail adds to the sentence: Normal says nothing. */
const DETAIL_WORDS = { normal: "", thinking: ", with thinking open", verbose: ", with every step open" };

function reading(prefs: DesktopPrefs): string {
  const as = prefs.chatBubbles !== false ? "a chat" : "a transcript";
  const size = prefs.readerText ?? "medium";
  const where = prefs.previewPlacement === "beside" ? "beside" : "over";
  const detail = DETAIL_WORDS[defaultDetail(prefs)];
  return `Replies read as ${as} in ${size} text${detail}; previews open ${where} the terminal.`;
}

function dispatch(prefs: DesktopPrefs): string {
  const passes: [string, boolean][] = [
    ["triage", prefs.triageOn === true],
    ["tagging", !!prefs.tagCommand?.trim()],
    ["the check before done", prefs.reviewOn === true],
    ["parking", prefs.parkOn === true],
  ];
  const on = passes.filter(([, v]) => v).map(([w]) => w);
  const cap = setLimit(prefs.dispatchCap);
  const head =
    cap === null ? "Tasks start while their machine has room" : `Up to ${cap} ${cap === 1 ? "session works" : "sessions work"} at once on each machine`;
  if (!on.length) return `${head}; triage, the check before done and parking are off.`;
  return `${head}; ${listWords(on)} ${on.length === 1 ? "is" : "are"} on.`;
}

function agents(s: SummaryState): string {
  const stem = String(setting(s.settings, "quick_prompt_kind", "claude"));
  const kind = (stem === "opencode" ? "open_code" : stem) as AgentKind;
  const name = KIND_LABEL[kind] ?? stem;
  const model = s.settings[`${stem}_model`];
  const on = typeof model === "string" && model.trim() && model.trim() !== "default" ? model.trim() : "its default model";
  const where = setting(s.settings, "quick_prompt_new_worktree", false) === true ? "each on a fresh worktree" : "on the project's main branch";
  return `New tasks start with ${name} on ${on}, ${where}.`;
}

/** A command's name, cut to fit the sentence. */
const named = (name: string) => `“${name.length > 40 ? `${name.slice(0, 39).trimEnd()}…` : name}”`;

function quick(prefs: DesktopPrefs): string {
  const list = quickCommands(prefs);
  if (!list.length) return "No quick commands yet: add a prompt you send often.";
  const scoped = list.filter((c) => c.project).length;
  const scope = !scoped ? "for every project" : scoped === list.length ? "each for one project" : `${scoped} for one project`;
  return `${plural(list.length, "quick command")}, ${scope}; the first is ${named(list[0].name)}.`;
}

function leads(prefs: DesktopPrefs, s: SummaryState): string {
  const states = s.projects.flatMap((id) => (s.cards[id]?.lead ? [leadState(s.cards[id].lead, s.agents)] : []));
  const running = states.filter((x) => x === "running").length;
  const project = !states.length
    ? "No project has a lead yet"
    : running === states.length
      ? `${plural(states.length, "project has", "projects have")} a running lead`
      : `${plural(states.length, "project has", "projects have")} a lead, ${running} running`;
  const top = leadState(prefs.topLead, s.agents);
  return `${project}; the top lead ${top === "none" ? "isn't started" : top === "running" ? "is running" : "is stopped"}.`;
}

const PERMISSION_WORDS: Record<PermissionLevel, string> = {
  ask: "ask before tool calls",
  review: "have a reviewer approve tool calls",
  free: "run free",
};

function projects(prefs: DesktopPrefs, s: SummaryState): string {
  const n = s.listed ?? s.projects.length;
  const perms = PERMISSION_WORDS[permissionOf(prefs.permissionsDefault) ?? PERMISSIONS_DEFAULT];
  const care = careDefaultOf(prefs.careDefault) ?? "standard";
  return `${n ? plural(n, "project") : "No projects yet"}; unless one says otherwise, threads ${perms} with ${care} care.`;
}

function machines(prefs: DesktopPrefs): string {
  const list = machineList(prefs);
  if (!list.length) return "Just this Mac; add a machine to run tasks on it too.";
  const names = list.map((m) => m.name);
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  const pick = prefs.newTasksRunOn;
  const first = pick === HERE ? "this Mac" : pick && names.includes(pick) ? pick : names[0];
  return `${listWords(["This Mac", ...shown])}; new tasks run on ${first} when it's reachable.`;
}

function updates(s: SummaryState): string {
  const head = "Updates ask before they download";
  const u = s.update;
  const now: Record<UpdateState["kind"], string> = {
    idle: "checked every few hours",
    checking: "checking now",
    current: "you're on the latest version",
    available: `${"version" in u ? u.version : ""} is available`,
    downloading: `${"version" in u ? u.version : ""} is downloading`,
    preparing: `restarting into ${"version" in u ? u.version : ""}`,
    ready: `${"version" in u ? u.version : ""} is installed and waiting`,
    error: "the last check failed",
  };
  return `${head}; ${now[u.kind]}.`;
}

function notifications(prefs: DesktopPrefs, s: SummaryState): string {
  const p = readPushPrefs(prefs);
  const head = `Notifications are on ${prefs.sounds !== false ? "with" : "without"} chimes`;
  const days = daysWords(p.quietDays);
  if (!p.quietOn || p.quietFrom === p.quietTo || days === "No days") return `${head}, and no quiet hours.`;
  const when = days === "Every day" ? "" : ` on ${days === "Weekdays" || days === "Weekends" ? days.toLowerCase() : days}`;
  return `${head}; quiet from ${clockOn(p.quietFrom, s.h24)} to ${clockOn(p.quietTo, s.h24)}${when}.`;
}

function privacy(prefs: DesktopPrefs, s: SummaryState): string {
  const metrics =
    prefs.keepMetrics === false
      ? "Workflow metrics are off"
      : `Workflow metrics, never what you type, ${s.metricsHub ? `go to ${s.metricsHub}` : "stay on this machine"}`;
  return `${metrics}; the usage log is ${prefs.keepUseLog === true ? "on" : "off"}.`;
}

function shortcuts(prefs: DesktopPrefs): string {
  const entry = prefs.quickEntry ?? QUICK_ENTRY_DEFAULT;
  const capture = prefs.quickCapture ?? QUICK_CAPTURE_DEFAULT;
  const from = [
    ...(entry !== "off" ? [`${hotkeyLabel(entry)} opens Quick entry`] : []),
    ...(capture !== "off" ? [`${hotkeyLabel(capture)} starts a task`] : []),
  ];
  return from.length ? `From any app, ${listWords(from)}; ⌘K finds anything here.` : "No hotkeys from other apps; ⌘K finds anything here.";
}

function experimental(s: SummaryState): string {
  const on = s.experimental;
  return on.length ? `${listWords(on)} ${on.length === 1 ? "is" : "are"} on.` : "Nothing experimental is on.";
}

/** The sentence `tab` opens with. */
export function summaryFor(tab: SettingsTab, prefs: DesktopPrefs, state: SummaryState): string {
  switch (tab) {
    case "Appearance":
      return appearance(prefs);
    case "Sessions":
      return sessions(prefs, state);
    case "Reading & previews":
      return reading(prefs);
    case "Dispatch & automations":
      return dispatch(prefs);
    case "Agents":
      return agents(state);
    case "Quick commands":
      return quick(prefs);
    case "Leads":
      return leads(prefs, state);
    case "Projects":
      return projects(prefs, state);
    case "Machines":
      return machines(prefs);
    case "n8n":
      return n8nLine(state.n8n?.instance ?? null, state.n8n?.snapshot ?? null, state.n8n?.now ?? 0);
    case "Updates":
      return updates(state);
    case "Notifications":
      return notifications(prefs, state);
    case "Privacy":
      return privacy(prefs, state);
    case "Shortcuts":
      return shortcuts(prefs);
    case "Terminal app":
      return "The nebula TUI's own settings. Nothing here changes this app.";
    case "Experimental":
      return experimental(state);
  }
}
