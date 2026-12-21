// nebula's settings, as the TUI's settings overlay lays them out
// (nebula-tui/src/config.rs SETTINGS_TABS), so either app edits the same
// file the same way. Rows marked `tui` only change how the terminal app
// looks; the desktop app shows them so every setting has one home.
import { invoke } from "@tauri-apps/api/core";
import { isPreview, readSettings } from "./client";
import { HARNESSES } from "./actions";
import { LAUNCH } from "./launch";
import { KIND_LABEL, settingsStem } from "./status";
import { CLAUDE_MODELS } from "./modelCatalog";
import { effortLabel } from "./stripMenus";

export type Settings = Record<string, unknown>;

export type Row =
  | { type: "bool"; key: string; label: string; hint: string; def: boolean; /** Reset takes the key out, where the terminal app's own default differs. */ unset?: boolean; tui?: boolean; invert?: boolean }
  | { type: "choice"; key: string; label: string; hint: string; def: string; options: string[]; /** What an option reads as, where its value wouldn't do. */ labels?: Record<string, string>; tui?: boolean }
  | { type: "text"; key: string; label: string; hint: string; def: string; placeholder?: string; suggestions?: string[]; tui?: boolean };

export const SOUNDS = ["off", "bell", "Glass", "Ping", "Pop", "Hero", "Purr", "Tink", "Submarine", "Funk", "Blow", "Bottle", "Frog", "Morse", "Sosumi", "Basso"];
export const THEMES = ["default", "ocean", "forest", "rose", "amber", "lavender", "coral", "slate", "sand", "mono"];

// Grouped as Settings shows them rather than as the TUI's tabs: the same
// keys, written the same way, so either app still edits one file.

export const SESSIONS: Row[] = [
  { type: "choice", key: "session_idle_timeout", label: "Idle session timeout", hint: "Stop idle sessions in worktrees nobody is looking at. Busy ones are spared.", def: "5m", options: ["off", "1m", "5m", "15m", "30m", "1h"], labels: { off: "Never", "1m": "1 minute", "5m": "5 minutes", "15m": "15 minutes", "30m": "30 minutes", "1h": "1 hour" } },
  { type: "bool", key: "prewarm_agents", label: "Warm spare agent", hint: "Keep a spare CLI booted in the selected worktree so new tasks start instantly.", def: true },
  { type: "bool", key: "prewarm_sessions", label: "Prewarm dead sessions", hint: "Boot a worktree's stopped sessions while it's selected, so attaching is instant.", def: true },
  { type: "choice", key: "preset_text", label: "Preset text", hint: "Where a new agent preset's text goes: before the task, after it, or both.", def: "prefix", options: ["prefix", "postfix", "prefix & postfix"], labels: { prefix: "Before the task", postfix: "After the task", "prefix & postfix": "Before and after" } },
];

export const WORKTREES: Row[] = [
  { type: "text", key: "worktree_base_branch", label: "Worktree base branch", hint: "Branch new worktrees start from. Empty is origin's default branch.", def: "", placeholder: "auto" },
  { type: "bool", key: "delete_empty_worktree", label: "Delete emptied worktree", hint: "Deleting a worktree's last session deletes the worktree too, without asking.", def: false },
];

/** How the TUI behaves, apart from how it looks. */
export const TUI_BEHAVIOUR: Row[] = [
  { type: "bool", key: "hide_uninstalled_harnesses", label: "Hide missing agents", hint: "Only list agents installed on this machine when picking one.", def: false, tui: true },
  { type: "bool", key: "remember_harness", label: "Remember the last agent", hint: "An agent and model picked for a session becomes the default for the next one.", def: false, tui: true },
  { type: "bool", key: "quick_prompt_focus", label: "Focus on launch", hint: "Enters a new session's terminal when it starts.", def: false, tui: true },
  { type: "choice", key: "editor", label: "File editor", hint: "What its file finder and ⌥click open files in. NEBULA_EDITOR overrides it.", def: "vim", options: ["vim", "nvim", "nano", "emacs", "hx"], tui: true },
  { type: "bool", key: "palette_enter_attaches", label: "Search Enter attaches", hint: "Enter in its / search opens the session in the terminal.", def: true, tui: true },
  { type: "bool", key: "close_finder_on_open", label: "Finder closes on open", hint: "Opening a file closes its finder, so quitting the editor is one Esc.", def: true, tui: true },
];

export const TUI_SOUNDS: Row[] = [
  { type: "choice", key: "done_sound", label: "Done sound", hint: "Played when a turn finishes. Off, the terminal bell, or a macOS sound.", def: "Glass", options: SOUNDS, labels: { off: "Off", bell: "Terminal bell" }, tui: true },
  { type: "choice", key: "feedback_sound", label: "Feedback sound", hint: "Played when a turn stops to ask you. Off also silences its notification.", def: "Sosumi", options: SOUNDS, labels: { off: "Off", bell: "Terminal bell" }, tui: true },
];

export const MACHINE_ROWS: Row[] = [
  { type: "bool", key: "ssh_sync_config", label: "Sync settings over ssh", hint: "nebula ssh and tunnel carry config.json and presets to the remote.", def: true },
];

export const TUI_APPEARANCE: Row[] = [
  { type: "bool", key: "show_all_worktrees", label: "Show all worktrees", hint: "Every worktree gets a band, even with nothing running in it.", def: true, tui: true },
  { type: "bool", key: "animations", label: "Animations", hint: "Status text sweep and splash motion.", def: true, tui: true },
  { type: "bool", key: "black_background", label: "Black background", hint: "Pure black instead of the terminal's own background.", def: true, tui: true },
  { type: "choice", key: "session_pane", label: "Session pane", hint: "Where it shows the session under the cursor.", def: "right", options: ["right", "bottom"], labels: { right: "On the right", bottom: "At the bottom" }, tui: true },
  { type: "choice", key: "worktree_layout", label: "Worktree layout", hint: "Each worktree's sessions as cards, or as a compact list.", def: "cards", options: ["cards", "list"], labels: { cards: "Cards", list: "List" }, tui: true },
  { type: "bool", key: "card_issue_number", label: "Card issue number", hint: "Show the GitHub issue a session started from on its card.", def: true, tui: true },
  { type: "bool", key: "hide_card_marks", label: "Card marks", hint: "Show the ▶, ❯ and › marks on cards.", def: false, invert: true, tui: true },
  { type: "bool", key: "hide_draft_prs", label: "Draft pull requests", hint: "List draft pull requests alongside ready ones.", def: false, invert: true, tui: true },
];

export const AGENTS_HEAD: Row[] = [
  // Stored under the TUI's names (settingsStem), and grok is one the TUI offers too.
  { type: "choice", key: "quick_prompt_kind", label: "Default agent", hint: "The agent new tasks start with, here and in the terminal app.", def: "claude", options: [...HARNESSES.map(settingsStem), "grok"], labels: { ...Object.fromEntries(HARNESSES.map((k) => [settingsStem(k), KIND_LABEL[k]])), grok: "Grok" } },
  { type: "bool", key: "quick_prompt_new_worktree", label: "New worktree by default", hint: "New tasks start on a fresh worktree instead of the project's main branch.", def: false },
];

/** Enabled / Model / Effort for each harness, as the Agents tab has them. */
export function harnessRows(): { title: string; rows: Row[] }[] {
  return HARNESSES.map((k) => {
    const stem = settingsStem(k);
    const rows: Row[] = [
      // On or off as this app reads it when unset (harnesses.ts enabledKinds);
      // the terminal app reads unset as on, so a reset leaves it unset.
      { type: "bool", key: `${stem}_enabled`, label: "Enabled", hint: `Offer ${KIND_LABEL[k]} when starting a task.`, def: k === "claude", unset: true },
      { type: "text", key: `${stem}_model`, label: "Model", hint: "The model new sessions launch with. Empty is the agent's own.", def: "default", placeholder: "Default", ...(k === "claude" ? { suggestions: CLAUDE_MODELS.map((m) => m.id) } : {}) },
    ];
    const effort = { key: `${stem}_effort`, label: "Effort", hint: "Reasoning effort new sessions launch with.", def: "default" };
    const levels = ["default", ...LAUNCH[k].efforts];
    // What nebula passes on (its harness.rs): OpenCode takes none and Muse's
    // waits on its CLI. Cursor's levels go by the model, so it's typed.
    if (k === "cursor") rows.push({ type: "text", ...effort, placeholder: "Default", suggestions: ["low", "medium", "high", "xhigh", "max"] });
    else if (k !== "open_code" && k !== "muse") rows.push({ type: "choice", ...effort, options: levels, labels: Object.fromEntries(levels.map((l) => [l, effortLabel(l)])) });
    return { title: KIND_LABEL[k], rows };
  });
}

/** Every row declared as data. */
export function dataRows(): Row[] {
  return [
    ...TUI_APPEARANCE,
    ...SESSIONS,
    ...WORKTREES,
    ...TUI_BEHAVIOUR,
    ...TUI_SOUNDS,
    ...MACHINE_ROWS,
    ...AGENTS_HEAD,
    ...harnessRows().flatMap((h) => h.rows),
  ];
}

export function value(s: Settings, row: Row): unknown {
  const v = s[row.key];
  // Cleared by hand, a model or effort is the CLI's own, as it is at launch.
  return v === undefined || v === null || (v === "" && row.def === "default") ? row.def : v;
}

// ---- reading and writing ----

let previewSettings: Settings = { codex_enabled: true, cursor_enabled: true };

export async function loadSettings(): Promise<Settings> {
  return isPreview() ? { ...previewSettings } : readSettings();
}

/** One key, written the way the TUI writes it (settings.rs). */
export async function writeSetting(key: string, v: unknown): Promise<void> {
  if (isPreview()) {
    previewSettings = { ...previewSettings, [key]: v };
    return;
  }
  await invoke("write_setting", { key, value: v });
}

export async function writeProjectSetting(repo: string, field: string, v: string): Promise<void> {
  if (isPreview()) {
    const projects = { ...((previewSettings.projects as Record<string, Record<string, string>>) ?? {}) };
    projects[repo] = { ...(projects[repo] ?? {}), [field]: v };
    previewSettings = { ...previewSettings, projects };
    return;
  }
  await invoke("write_project_setting", { repo, field, value: v });
}

export function projectSetting(s: Settings, repo: string, field: string): string {
  const entry = (s.projects as Record<string, Record<string, unknown>> | undefined)?.[repo];
  const v = entry?.[field];
  return typeof v === "string" ? v : "";
}
