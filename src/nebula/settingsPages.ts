// The settings the phone changes (S95), as rows both apps share: Every
// thread (the defaults each machine gives its threads), a project's page and
// a thread's. Which rows there are, their choices and words (the desktop's,
// from settingsRows.ts), where a value comes from (the project, or the
// default it follows), the per-machine merge ("pc: Careful · Mac:
// Standard"), and what a change writes on a machine, with the machine's
// state as it reads after. Pure, so its tests run under Node.
import { HAND_ROWS } from "./settingsRows.ts";
import { CARE_DEFAULTS, CARE_LEVELS, careDefaultOf, careOf, withCare, type CareLevel } from "./care.ts";
import { entryIn, type Field } from "./projectFields.ts";

export interface Choice {
  id: string;
  label: string;
}

export type RowKind = "choice" | "switch" | "text" | "lines" | "money" | "list";

export interface PageRow {
  id: string;
  label: string;
  hint: string;
  kind: RowKind;
  choices?: Choice[];
}

/** What one machine says, as the phone reads it from its serve. */
export interface MachineSettings {
  /** The desktop prefs (`read_desktop_prefs`). */
  prefs: Record<string, unknown>;
  /** nebula's settings (`read_settings`), with `projects` by repo path. */
  settings: Record<string, unknown>;
  /** `session_health_settings`; null from a machine without it. */
  health: { idleCompaction: boolean; autoContinue: boolean } | null;
  /** `sync_status`: the machine's switch and each project's mode. */
  sync: { on: boolean; repos: { repo: string; mode: string }[] } | null;
}

export const EMPTY_MACHINE: MachineSettings = { prefs: {}, settings: {}, health: null, sync: null };

/** A command for the machine's serve. */
export interface Write {
  cmd: string;
  args: Record<string, unknown>;
}

export type PermissionLevel = "ask" | "review" | "free";

export const PERMISSION_CHOICES: { id: PermissionLevel; label: string }[] = [
  { id: "ask", label: "Ask me" },
  { id: "review", label: "Reviewer approves" },
  { id: "free", label: "Run free" },
];

/** What each permissions level does, in words (both apps' pages). */
export const PERMISSION_NOTES: Record<PermissionLevel, string> = {
  ask: "Claude asks before commands and edits, as set in your Claude settings.",
  review:
    "When a Claude thread would ask you, Claude Opus 5.5 decides first: it allows reading, edits in the project, builds and tests, and notes written to Claude's memory, your Obsidian vault, Observatory's settings or the scratchpad. It passes you anything destructive, elsewhere outside the project, touching secrets or changing things online. When it's unsure, slow or fails, you're asked as usual. Each call costs about a cent and takes a few seconds.",
  free: "Claude threads start in bypass mode and never ask: commands, edits, MCP tools and skills run anywhere on the machine, and the project's folders are trusted. Still refused: ~/Library (threads may only read Observatory's own folders there, to debug it), your keys and sign-ins, the keychain, sudo, deleting folders outside the checkout, force-pushing main, shutting down and wiping disks, and changing shell startup files (~/.zshrc, ~/.bashrc), ~/.gitconfig or Claude's own settings and hooks. These limits catch mistakes; they aren't a sandbox against an agent set on getting past them.",
};

/** Each level in a line, where there's room for no more (Add project). */
export const PERMISSION_LINES: Record<PermissionLevel, string> = {
  ask: "Claude asks before commands and edits.",
  review: "A reviewer model answers what Claude would ask you, and passes you the rest.",
  free: "Threads never ask, anywhere on the machine, except for fixed limits such as sudo and your keys.",
};

/** Days a thread sits unchanged before it's parked, when not set (park.ts). */
export const DEFAULT_PARK_DAYS = 14;
const PARK_DAYS = [1, 2, 3, 5, 7, 14, 30];

const ON_OFF: Choice[] = [
  { id: "on", label: "On" },
  { id: "off", label: "Off" },
];
const careChoices: Choice[] = CARE_DEFAULTS.map((c) => ({ id: c.id, label: c.label }));
const permChoices: Choice[] = PERMISSION_CHOICES;

/** The desktop's label and hint for a row, by its id. */
function words(id: string, over: Partial<PageRow> = {}): Pick<PageRow, "id" | "label" | "hint"> {
  const r = HAND_ROWS.find((x) => x.id === id);
  return { id, label: over.label ?? r?.label ?? id, hint: over.hint ?? r?.hint ?? "" };
}

const row = (id: string, kind: RowKind, choices?: Choice[], over: Partial<PageRow> = {}): PageRow => ({ ...words(id, over), kind, ...(choices ? { choices } : {}) });

/** Settings › Every thread: one value per machine. */
export const EVERY_THREAD_ROWS: PageRow[] = [
  row("permissions-default", "choice", permChoices),
  row("care-default", "choice", careChoices),
  row("main-sync-default", "switch", ON_OFF),
  row("idle-compaction", "switch", ON_OFF),
  row("auto-continue", "switch", ON_OFF),
  row("auto-close", "switch", ON_OFF),
  row("park-on", "switch", ON_OFF),
  row(
    "park-days",
    "choice",
    PARK_DAYS.map((n) => ({ id: String(n), label: `${n} ${n === 1 ? "day" : "days"}` })),
  ),
];

/** A project's page, in the desktop page's groups. `project-base`'s choices
 *  are the project's branches, read when it's opened. */
export const PROJECT_GROUPS: { title: string; rows: PageRow[] }[] = [
  { title: "What lives here", rows: [row("project-description", "text")] },
  {
    title: "Permissions and checks",
    rows: [
      row("project-permissions", "choice", [{ id: "default", label: "Default" }, ...permChoices]),
      row("project-care", "choice", [{ id: "default", label: "Default" }, ...careChoices]),
      row("project-scope", "switch", ON_OFF),
      row("project-checks", "switch", ON_OFF, { hint: "Check finished work before it shows as done." }),
      row("project-check-commands", "lines", undefined, { label: "Check commands", hint: "Run in the checkout, one per line, before a read-only reviewer reads the result." }),
      row("project-budget", "money"),
    ],
  },
  {
    title: "How tasks run",
    rows: [
      row("project-where", "choice", [
        { id: "isolated", label: "Own worktree" },
        { id: "shared", label: "Main checkout" },
      ]),
      row("project-base", "choice", [{ id: "default", label: "Default" }]),
      row("project-push", "switch", ON_OFF),
      row("project-main-sync", "choice", [
        { id: "default", label: "Default" },
        { id: "on", label: "On" },
        { id: "off", label: "Off" },
      ]),
      row("project-run", "text"),
      row("project-shared-files", "list", undefined, { hint: "Files each new worktree gets from the main checkout. Change them in the Mac app." }),
    ],
  },
  { title: "In the list", rows: [row("project-hidden", "switch", ON_OFF, { label: "Hidden", hint: "Out of the desktop's sidebar and ⌘1–9. Its threads still reach Decisions." })] },
];

export const PROJECT_ROWS: PageRow[] = PROJECT_GROUPS.flatMap((g) => g.rows);

export const rowById = (id: string): PageRow | undefined => [...EVERY_THREAD_ROWS, ...PROJECT_ROWS].find((r) => r.id === id);

/** A value's words in a row: its choice's label, else itself. */
export function labelOf(r: PageRow | undefined, value: string | null): string {
  if (value === null) return "Not reached";
  return r?.choices?.find((c) => c.id === value)?.label ?? value;
}

const permissionOf = (x: unknown): PermissionLevel | undefined => (x === "ask" || x === "review" || x === "free" ? x : undefined);
const permDefault = (m: MachineSettings): PermissionLevel => permissionOf(m.prefs.permissionsDefault) ?? "ask";
const careDefault = (m: MachineSettings) => careDefaultOf(m.prefs.careDefault) ?? "standard";
const onOff = (b: boolean) => (b ? "on" : "off");

// ---- Every thread ----

/** A machine's value for an Every thread row; null when it doesn't say. */
export function everyValue(id: string, m: MachineSettings): string | null {
  switch (id) {
    case "permissions-default":
      return permDefault(m);
    case "care-default":
      return careDefault(m);
    case "main-sync-default":
      return m.sync ? onOff(m.sync.on) : null;
    case "idle-compaction":
      return m.health ? onOff(m.health.idleCompaction) : null;
    case "auto-continue":
      return m.health ? onOff(m.health.autoContinue) : null;
    case "auto-close":
      return onOff(m.prefs.autoCloseSafe !== false);
    case "park-on":
      return onOff(m.prefs.parkOn === true);
    case "park-days": {
      const d = m.prefs.parkDays;
      return String(typeof d === "number" && d > 0 ? d : DEFAULT_PARK_DAYS);
    }
    default:
      return null;
  }
}

export interface Across {
  /** The one value, when every machine reached agrees. */
  value: string | null;
  /** "Careful", or "pc: Careful · Mac: Standard". */
  text: string;
  /** The machines not reached (or not saying), by name. */
  missing: string[];
}

/** A row's value over the machines: one when the reached ones agree, each
 *  machine's when they don't. */
export function across(id: string, machines: { name: string; m: MachineSettings | null }[]): Across {
  const r = rowById(id);
  const said = machines.flatMap(({ name, m }) => {
    const v = m ? everyValue(id, m) : null;
    return v === null ? [] : [{ name, v }];
  });
  const missing = machines.filter((x) => !said.some((s) => s.name === x.name)).map((x) => x.name);
  if (!said.length) return { value: null, text: "Not reached", missing };
  const same = said.every((s) => s.v === said[0].v);
  return {
    value: same ? said[0].v : null,
    text: same ? labelOf(r, said[0].v) : said.map((s) => `${s.name}: ${labelOf(r, s.v)}`).join(" · "),
    missing,
  };
}

/** "Mac wasn't reached, so it keeps its own until you change it there." */
export function outOfStep(missing: string[]): string | null {
  if (!missing.length) return null;
  const names = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}`;
  return `${names} ${missing.length === 1 ? "wasn't" : "weren't"} reached, so ${missing.length === 1 ? "it's" : "they're"} out of step until you change it there.`;
}

/** Set one desktop pref, or clear it back to its default (`undefined`). */
function prefWrite(m: MachineSettings, key: string, v: unknown): { write: Write; next: MachineSettings } {
  const prefs = { ...m.prefs };
  if (v === undefined) delete prefs[key];
  else prefs[key] = v;
  return {
    write: { cmd: "write_desktop_prefs", args: v === undefined ? { prefs: {}, removed: [key] } : { prefs: { [key]: v }, removed: [] } },
    next: { ...m, prefs },
  };
}

/** What setting an Every thread row to `value` writes on a machine, the
 *  same way the desktop's Settings saves it, and how the machine reads after. */
export function everyWrite(id: string, value: string, m: MachineSettings): { write: Write; next: MachineSettings } {
  const on = value === "on";
  switch (id) {
    case "permissions-default":
      return prefWrite(m, "permissionsDefault", value === "ask" ? undefined : permissionOf(value));
    case "care-default":
      return prefWrite(m, "careDefault", value === "standard" ? undefined : careDefaultOf(value));
    case "auto-close":
      return prefWrite(m, "autoCloseSafe", on ? undefined : false);
    case "park-on":
      return prefWrite(m, "parkOn", on || undefined);
    case "park-days": {
      const days = Number(value);
      return prefWrite(m, "parkDays", days === DEFAULT_PARK_DAYS ? undefined : days);
    }
    case "main-sync-default":
      return {
        write: { cmd: "set_main_sync", args: { on, repo: null, mode: null } },
        next: { ...m, sync: { repos: m.sync?.repos ?? [], on } },
      };
    case "idle-compaction":
    case "auto-continue": {
      const key = id === "idle-compaction" ? "idleCompaction" : "autoContinue";
      const health = { idleCompaction: m.health?.idleCompaction ?? false, autoContinue: m.health?.autoContinue ?? false, [key]: on };
      return {
        write: { cmd: "set_session_health", args: { idleCompaction: key === "idleCompaction" ? on : null, autoContinue: key === "autoContinue" ? on : null } },
        next: { ...m, health },
      };
    }
    default:
      throw new Error(`No such setting: ${id}`);
  }
}

// ---- A project ----

export interface ProjectValue {
  /** A choice's id, "on"/"off", or the text. */
  value: string;
  /** What the row shows. */
  shown: string;
  /** Set for this project, or following the default. */
  from: "project" | "default";
}

const projectEntry = (m: MachineSettings, repo: string) => entryIn(m.settings, repo);

function runCommand(m: MachineSettings, repo: string): string {
  const e = (m.settings.projects as Record<string, Record<string, unknown>> | undefined)?.[repo]?.run_command;
  return typeof e === "string" ? e.trim() : "";
}

const syncMode = (m: MachineSettings, repo: string) => {
  const mode = m.sync?.repos.find((r) => r.repo === repo)?.mode;
  return mode === "on" || mode === "off" ? mode : "default";
};

/** A project row's value on a machine, and where it comes from. */
export function projectValue(id: string, m: MachineSettings, repo: string): ProjectValue {
  const e = projectEntry(m, repo);
  const own = (value: string, shown: string): ProjectValue => ({ value, shown, from: "project" });
  const dflt = (value: string, shown: string): ProjectValue => ({ value, shown, from: "default" });
  switch (id) {
    case "project-description":
      return e.description ? own(e.description, e.description) : dflt("", "Not written yet");
    case "project-permissions": {
      const p = permissionOf(e.permissions);
      return p ? own(p, labelOf(rowById(id), p)) : dflt("default", labelOf(rowById(id), permDefault(m)));
    }
    case "project-care": {
      const c = careDefaultOf(e.care);
      return c ? own(c, labelOf(rowById(id), c)) : dflt("default", labelOf(rowById(id), careDefault(m)));
    }
    case "project-scope":
      return e.keep_to_project === "off" ? own("off", "Off") : dflt("on", "On");
    case "project-checks":
      return e.checks_off === "on" ? own("off", "Off for this project") : dflt("on", "On");
    case "project-check-commands":
      return e.checks ? own(e.checks, e.checks.split("\n").join(" · ")) : dflt("", "None");
    case "project-budget":
      return e.daily_budget ? own(e.daily_budget, `$${e.daily_budget} a day`) : dflt("", "None");
    case "project-where":
      return e.where_tasks_run === "shared" ? own("shared", "Main checkout") : dflt("isolated", "Own worktree");
    case "project-base": {
      const base = typeof m.settings.worktree_base_branch === "string" && m.settings.worktree_base_branch.trim();
      return e.start_from ? own(e.start_from, e.start_from) : dflt("default", base || "origin's default branch");
    }
    case "project-push":
      return e.push_after_turn === "on" ? own("on", "On") : dflt("off", "Off");
    case "project-main-sync": {
      const mode = syncMode(m, repo);
      return mode === "default" ? dflt("default", m.sync?.on ? "On" : "Off") : own(mode, mode === "on" ? "On" : "Off");
    }
    case "project-run": {
      const run = runCommand(m, repo);
      return run ? own(run, run) : dflt("", "The checkout's .nebula.json");
    }
    case "project-shared-files": {
      const files = (e.shared_files ?? "").split("\n").filter(Boolean);
      return files.length ? own(e.shared_files!, files.map((l) => l.replace(/^(copy|link) (.*)$/, "$2 ($1)")).join(" · ")) : dflt("", "None");
    }
    case "project-hidden": {
      const hidden = (m.prefs.hiddenProjects as Record<string, number> | undefined)?.[repo] !== undefined;
      return hidden ? own("on", "Hidden") : dflt("off", "Shown");
    }
    default:
      return dflt("", "");
  }
}

/** "Default (Ask me)" or "Run free · this project", for a row's line. */
export function fromWords(v: ProjectValue): string {
  return v.from === "default" ? `${v.shown} · default` : `${v.shown} · this project`;
}

/** The config field each card-kept row writes. */
const FIELD_OF: Record<string, Field> = {
  "project-description": "description",
  "project-permissions": "permissions",
  "project-care": "care",
  "project-scope": "keep_to_project",
  "project-checks": "checks_off",
  "project-check-commands": "checks",
  "project-budget": "daily_budget",
  "project-where": "where_tasks_run",
  "project-base": "start_from",
  "project-push": "push_after_turn",
};

function withEntryField(m: MachineSettings, repo: string, field: string, v: string): MachineSettings {
  const projects = { ...((m.settings.projects as Record<string, Record<string, unknown>>) ?? {}) };
  const entry = { ...(projects[repo] ?? {}) };
  if (v) entry[field] = v;
  else delete entry[field];
  if (Object.keys(entry).length) projects[repo] = entry;
  else delete projects[repo];
  return { ...m, settings: { ...m.settings, projects } };
}

/** The string a row's value is kept as ("" is the default). */
function stored(id: string, value: string): string {
  const v = value.trim();
  switch (id) {
    case "project-permissions":
    case "project-care":
    case "project-base":
      return v === "default" ? "" : v;
    case "project-scope":
      return v === "off" ? "off" : "";
    case "project-checks":
      return v === "off" ? "on" : "";
    case "project-where":
      return v === "shared" ? "shared" : "";
    case "project-push":
      return v === "on" ? "on" : "";
    case "project-budget": {
      const n = Number(v.replace(/^\$/, ""));
      return n > 0 ? String(n) : "";
    }
    case "project-check-commands":
      return v
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .join("\n");
    default:
      return v;
  }
}

/** What setting a project row to `value` writes on its machine, and how
 *  the machine reads after. `now` stamps a project hidden. */
export function projectWrite(id: string, value: string, repo: string, m: MachineSettings, now = 0): { write: Write; next: MachineSettings } {
  const field = FIELD_OF[id];
  if (field) {
    const v = stored(id, value);
    return { write: { cmd: "write_project_setting", args: { repo, field, value: v } }, next: withEntryField(m, repo, field, v) };
  }
  switch (id) {
    case "project-run": {
      const v = value.trim();
      return { write: { cmd: "write_project_setting", args: { repo, field: "run_command", value: v } }, next: withEntryField(m, repo, "run_command", v) };
    }
    case "project-main-sync": {
      const mode = value === "on" || value === "off" ? value : "default";
      const repos = [...(m.sync?.repos ?? []).filter((r) => r.repo !== repo), { repo, mode }];
      return { write: { cmd: "set_main_sync", args: { on: null, repo, mode } }, next: { ...m, sync: { on: m.sync?.on ?? false, repos } } };
    }
    case "project-hidden": {
      const hiddenProjects = { ...((m.prefs.hiddenProjects as Record<string, number>) ?? {}) };
      if (value === "on") hiddenProjects[repo] = now;
      else delete hiddenProjects[repo];
      return prefWrite(m, "hiddenProjects", hiddenProjects);
    }
    default:
      throw new Error(`No such setting: ${id}`);
  }
}

// ---- A thread ----

/** A thread's care, as its sheet offers it: Quick, Default, Careful. */
export const THREAD_CARE: Choice[] = CARE_LEVELS.map((c) => ({ id: c.id ?? "default", label: c.label }));

export const threadCareOf = (m: MachineSettings, agentId: string): string => careOf(m.prefs, agentId) ?? "default";

/** Set a thread's care (the desktop keeps it in its prefs, by agent id). */
export function threadCareWrite(agentId: string, value: string, m: MachineSettings): { write: Write; next: MachineSettings } {
  const care: CareLevel | null = value === "quick" || value === "careful" ? value : null;
  const { careLevels } = withCare({ careLevels: m.prefs.careLevels as Record<string, CareLevel> | undefined }, agentId, care);
  return prefWrite(m, "careLevels", careLevels);
}

/** "opus · high effort", "The CLI's default model": what nebula started it with. */
export function launchWords(agent: { model: string | null; effort: string | null }): { model: string; effort: string } {
  const set = (x: string | null) => (x && x !== "default" ? x : null);
  return { model: set(agent.model) ?? "The CLI's default", effort: set(agent.effort) ?? "The CLI's default" };
}
