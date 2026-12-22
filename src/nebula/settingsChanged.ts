// Which Settings rows you've changed from their defaults, and what putting
// one back writes. Rows declared as data (settings.ts) carry their default
// as `def`; the hand-written ones (settingsRows.ts) have theirs here, read
// the same way their controls read them, so a value saved as the default
// itself (a switch turned off and on again) isn't counted as a change.
// Rows that aren't a value (Updates, the usage log's file, leads, the
// shortcut list) have none and never show as changed. Kept free of the app
// so its tests run under plain Node.
import { lookOf } from "./palettes.ts";
import type { DesktopPrefs } from "./theme";
import type { Row, Settings } from "./settings";
import type { SettingEntry } from "./settingsRows";
import type { CleanupPolicy } from "./cleanupPolicy";
import { PERMISSIONS_DEFAULT, type ProjectCard } from "./cards.ts";
import { LINE_DEFAULT, SIZE_DEFAULT, TERM_FONTS, termFont } from "./termfont.ts";
import { setLimit } from "./machineLoad.ts";
import { DEFAULT_STALE_DAYS } from "./triage.ts";
import { DEFAULT_TASK_BUDGET } from "./stuck.ts";
import { DEFAULT_PARK_DAYS } from "./park.ts";
import { QUICK_CAPTURE_DEFAULT } from "./quickCapture.ts";
import { QUICK_ENTRY_DEFAULT } from "./quickEntry.ts";
import { MODEL_DEFAULT, modelSettings, type ModelSettings } from "./intentModel.ts";
import { machineList } from "./machines.ts";
import { BRIEF_AT, CHECK_INS, QUIET_FROM, QUIET_TO, readPushPrefs } from "./pushPrefs.ts";

/** Everything a row's value is read from. */
export interface ChangeCtx {
  prefs: DesktopPrefs;
  /** nebula's settings, shared with the TUI. */
  settings: Settings;
  /** The sidebar's layout (sidebarLayout.ts), kept per Mac apart from the prefs. */
  layout: "river" | "columns";
  /** The project whose page Projects shows, by repo path (its commands). */
  repo?: string;
  /** That page's saved card: none yet (a draft) has nothing changed. */
  card?: ProjectCard | null;
  /** That page is Home's plain folder, which is Home for as long as it has a card. */
  folderHome?: boolean;
}

/** What putting a row back writes. */
export type Reset =
  | { kind: "prefs"; prefs: Partial<DesktopPrefs> }
  | { kind: "setting"; key: string; value: unknown }
  | { kind: "layout"; layout: "river" }
  | { kind: "project"; repo: string; field: string }
  | { kind: "card"; patch: Partial<ProjectCard> };

interface Default {
  /** The value as the row shows it, with unset read as the default. */
  read: (c: ChangeCtx) => unknown;
  def: unknown;
  reset: (c: ChangeCtx) => Reset;
}

type PrefKey = keyof DesktopPrefs;

/** A pref whose unset value is `def`; putting it back unsets it. */
const pref = (key: PrefKey, def: unknown, read?: (p: DesktopPrefs) => unknown): Default => ({
  read: (c) => (read ? read(c.prefs) : (c.prefs[key] ?? def)),
  def,
  reset: () => ({ kind: "prefs", prefs: { [key]: undefined } }),
});

/** A field of the worktree cleanup policy. Any change to the policy is a new
 *  list to OK, as WorktreeCleanup's own switches make it. */
const cleanup = (field: keyof CleanupPolicy, def: unknown): Default => ({
  read: (c) => c.prefs.cleanup?.[field] ?? def,
  def,
  reset: (c) => ({ kind: "prefs", prefs: { cleanup: { ...c.prefs.cleanup, [field]: undefined, confirmed: false } } }),
});

/** One of the selected project's commands; empty uses its .nebula.json. */
const projectCommand = (field: string): Default => ({
  read: (c) => {
    const entry = (c.settings.projects as Record<string, Record<string, unknown>> | undefined)?.[c.repo ?? ""];
    return typeof entry?.[field] === "string" ? entry[field] : "";
  },
  def: "",
  reset: (c) => ({ kind: "project", repo: c.repo ?? "", field }),
});

/** A field of the shown project's card, `def` when unset; putting it back
 *  writes `patch`. Permissions and Care unset follow the defaults page, so
 *  "changed" there means the project sets its own. */
const cardField = (read: (c: ProjectCard) => unknown, def: unknown, patch: Partial<ProjectCard>): Default => ({
  read: (c) => (c.card ? (read(c.card) ?? def) : def),
  def,
  reset: () => ({ kind: "card", patch }),
});

/** A field of ⌘K's model fallback (S143), read as the fallback reads it. */
const intentModel = (field: keyof ModelSettings): Default => ({
  read: (c) => modelSettings(c.prefs)[field],
  def: MODEL_DEFAULT[field],
  // Off is written out: an address with no switch beside it reads as on.
  reset: (c) => ({ kind: "prefs", prefs: { intentModel: { ...c.prefs.intentModel, [field]: field === "on" ? false : undefined } } }),
});

const HAND: Record<string, Default> = {
  // Appearance
  "app-mode": pref("mode", "system"),
  "app-theme": pref("look", "night", (p) => lookOf(p.look).id),
  "color-theme": {
    read: (c) => (typeof c.settings.theme === "string" && c.settings.theme.trim() ? c.settings.theme.trim().toLowerCase() : "default"),
    def: "default",
    reset: () => ({ kind: "setting", key: "theme", value: "default" }),
  },
  "sidebar-cat": pref("pet", true),
  "status-bar": pref("statusBar", true),
  "one-column-sidebar": { read: (c) => c.layout, def: "river", reset: () => ({ kind: "layout", layout: "river" }) },
  "terminal-size": pref("terminalFontSize", SIZE_DEFAULT, (p) => termFont(p).size),
  "terminal-line-spacing": pref("terminalLineHeight", LINE_DEFAULT, (p) => termFont(p).lineHeight),
  "terminal-font": pref("terminalFont", TERM_FONTS[0].id, (p) => (TERM_FONTS.find((f) => f.id === p.terminalFont) ?? TERM_FONTS[0]).id),
  // Sessions
  "auto-close": pref("autoCloseSafe", true),
  "made-under-rows": pref("madeUnderRows", true),
  "code-editor": pref("editor", ""),
  cleanup: cleanup("on", false),
  "cleanup-merged": cleanup("merged", true),
  "cleanup-idle": cleanup("idleDays", null),
  "cleanup-keep": cleanup("keepWhen", "any-local-files"),
  "draft-command": pref("draftCommand", ""),
  // Reading & previews
  "reader-text-size": pref("readerText", "medium"),
  "reader-width": pref("readerWidth", "reading"),
  "chat-bubbles": pref("chatBubbles", true),
  "read-detail": pref("readDetail", "normal"),
  "preselect-recommended": pref("preselectRecommended", false),
  "notes-folder": pref("notesFolder", ""),
  "preview-placement": pref("previewPlacement", undefined),
  "preview-hover": pref("previewOnHover", true),
  "preview-shown-files": pref("previewShownFiles", true),
  "dev-servers": pref("devServersInApp", true),
  "web-links": pref("webLinksInApp", false),
  // Dispatch & automations
  router: pref("routerCommand", ""),
  "dispatch-cap": pref("dispatchCap", null, (p) => setLimit(p.dispatchCap)),
  "task-budget": pref("taskBudget", DEFAULT_TASK_BUDGET),
  "triage-on": pref("triageOn", false),
  "triage-command": pref("triageCommand", ""),
  "triage-stale": pref("triageStaleDays", DEFAULT_STALE_DAYS),
  tagger: pref("tagCommand", ""),
  "review-on": pref("reviewOn", false),
  "review-command": pref("reviewCommand", ""),
  "park-on": pref("parkOn", false),
  "park-days": pref("parkDays", DEFAULT_PARK_DAYS),
  "suggest-on": pref("suggestNext", true),
  "suggest-command": pref("suggestCommand", ""),
  "automation-labels": pref("automationLabels", "", (p) => (p.automationLabels ?? []).join(", ")),
  // Agents
  "trust-preflight": pref("trustPreflight", false),
  "agent-teams": pref("agentTeams", false),
  "status-hooks": pref("statusHooks", true),
  "agent-cli-check": pref("agentCliCheck", true),
  // Projects: the defaults page, then the shown project's
  "projects-folder": pref("projectsFolder", ""),
  "permissions-default": pref("permissionsDefault", PERMISSIONS_DEFAULT),
  "care-default": pref("careDefault", "standard"),
  "project-run": projectCommand("run_command"),
  "project-open": projectCommand("open_command"),
  "project-base": cardField((c) => c.startFrom, null, { startFrom: undefined }),
  "project-push": cardField((c) => c.pushAfterTurn, false, { pushAfterTurn: false }),
  "project-scripts": cardField((c) => [c.setupCommand ?? "", c.archiveCommand ?? "", c.useOrcaYaml === true], ["", "", false], {
    setupCommand: undefined,
    archiveCommand: undefined,
    useOrcaYaml: undefined,
  }),
  "project-shared-files": cardField((c) => (c.sharedFiles ?? []).map((f) => `${f.mode} ${f.path}`).join("\n"), "", { sharedFiles: undefined }),
  "project-home": cardField((c) => c.isHome, false, { isHome: false, homeFolder: null }),
  "project-permissions": cardField((c) => c.permissions, null, { permissions: undefined }),
  "project-care": cardField((c) => c.care, null, { care: undefined }),
  "project-scope": cardField((c) => c.scopeOff, false, { scopeOff: undefined }),
  "project-checks": cardField((c) => c.reviewOff, false, { reviewOff: undefined }),
  "project-budget": cardField((c) => c.dailyBudget, null, { dailyBudget: undefined }),
  // Machines
  "machine-name": pref("machineName", ""),
  // The list (and the old one-line text it replaced): putting it back leaves no other machines.
  machines: {
    read: (c) => machineList(c.prefs).map((m) => `${m.name}=${m.url}`).join(","),
    def: "",
    reset: () => ({ kind: "prefs", prefs: { machineList: undefined, machines: undefined } }),
  },
  "new-tasks-run-on": pref("newTasksRunOn", ""),
  // Notifications
  sounds: {
    read: (c) => [c.prefs.sounds ?? true, c.prefs.soundVolume ?? 0.5],
    def: [true, 0.5],
    reset: () => ({ kind: "prefs", prefs: { sounds: undefined, soundVolume: undefined } }),
  },
  "sand-sound": pref("sandSound", false),
  "quiet-hours": {
    read: (c) => {
      const p = readPushPrefs(c.prefs);
      return [p.quietOn, p.quietFrom, p.quietTo];
    },
    def: [true, QUIET_FROM, QUIET_TO],
    reset: () => ({ kind: "prefs", prefs: { quietHours: undefined, quietFrom: undefined, quietTo: undefined } }),
  },
  "quiet-days": { read: (c) => readPushPrefs(c.prefs).quietDays.every(Boolean), def: true, reset: () => ({ kind: "prefs", prefs: { quietDays: undefined } }) },
  // Set on the phone (S98); reset here like any other.
  "phone-pushes": {
    read: (c) => {
      const p = readPushPrefs(c.prefs);
      return [p.pushWaiting, p.pushStopped, p.pushFinished];
    },
    def: [true, true, false],
    reset: () => ({ kind: "prefs", prefs: { pushWaiting: undefined, pushStopped: undefined, pushFinished: undefined } }),
  },
  "phone-check-ins": { read: (c) => readPushPrefs(c.prefs).checkIns.join(","), def: CHECK_INS.join(","), reset: () => ({ kind: "prefs", prefs: { checkIns: undefined } }) },
  "phone-brief": {
    read: (c) => {
      const p = readPushPrefs(c.prefs);
      return [p.briefOn, p.briefAt];
    },
    def: [false, BRIEF_AT],
    reset: () => ({ kind: "prefs", prefs: { briefOn: undefined, briefAt: undefined } }),
  },
  "menu-bar": pref("keepInMenuBar", true),
  // Privacy
  metrics: pref("keepMetrics", true),
  "metrics-to": { read: (c) => c.prefs.metricsTo ?? null, def: null, reset: () => ({ kind: "prefs", prefs: { metricsTo: undefined } }) },
  "use-log": pref("keepUseLog", false),
  // Shortcuts
  "quick-capture": pref("quickCapture", QUICK_CAPTURE_DEFAULT),
  "quick-entry": pref("quickEntry", QUICK_ENTRY_DEFAULT),
  "do-model": intentModel("on"),
  "do-endpoint": intentModel("endpoint"),
  "do-model-name": intentModel("model"),
};

/** A data row's default: its `def`, read the way its control reads it. */
function fromRow(row: Row): Default {
  return {
    read: (c) => {
      const set = c.settings[row.key];
      // Cleared by hand, a model or effort is the default (settings.ts value).
      const v = set === undefined || set === null || (set === "" && row.def === "default") ? row.def : set;
      return row.type === "bool" ? Boolean(v) : String(v);
    },
    def: row.def,
    reset: () => ({ kind: "setting", key: row.key, value: row.type === "bool" && row.unset ? null : row.def }),
  };
}

export type Defaults = Map<string, Default>;

/** The defaults of every row that has one, by its id: the data rows given
 *  (settings.ts dataRows) and the hand-written ones. */
export function settingDefaults(rows: Row[]): Defaults {
  const out: Defaults = new Map(Object.entries(HAND));
  for (const r of rows) out.set(r.key, fromRow(r));
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether `id` differs from its default; false for a row without one, for
 *  a project command with no project picked, and for Home on Home's folder. */
export function isChanged(defaults: Defaults, id: string, c: ChangeCtx): boolean {
  const d = defaults.get(id);
  if (!d || ((id === "project-run" || id === "project-open") && !c.repo)) return false;
  if (id === "project-home" && c.folderHome) return false;
  return !same(d.read(c), d.def);
}

/** The rows of `entries` that differ from their defaults. A row folded away
 *  under another (`parent`) counts only while that one is on and so shows
 *  it: cleanup's rules, under its switch. */
export function changedRows(defaults: Defaults, entries: readonly SettingEntry[], c: ChangeCtx): Set<string> {
  const out = new Set(entries.filter((e) => isChanged(defaults, e.id, c)).map((e) => e.id));
  for (const e of entries) if (e.parent && !defaults.get(e.parent)?.read(c)) out.delete(e.id);
  return out;
}

/** How many rows in each section differ from their defaults. */
export function changedCounts(entries: readonly SettingEntry[], changed: Set<string>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of entries) if (changed.has(e.id)) counts[e.tab] = (counts[e.tab] ?? 0) + 1;
  return counts;
}

/** What putting `id` back to its default writes; null when it has none. */
export function resetFor(defaults: Defaults, id: string, c: ChangeCtx): Reset | null {
  return defaults.get(id)?.reset(c) ?? null;
}
