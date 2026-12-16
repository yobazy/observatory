// Every row in Settings, in the order Settings shows them: the rows declared
// as data in settings.ts (each by its key) and the ones written by hand
// (settingsRows.ts). Settings' search, ⌘K and links into Settings all read
// this one list.
import {
  AGENTS_HEAD,
  EXPERIMENTAL,
  harnessRows,
  MACHINE_ROWS,
  SESSIONS,
  TUI_APPEARANCE,
  TUI_BEHAVIOUR,
  TUI_SOUNDS,
  WORKTREES,
  type Row,
} from "./settings";
import { HAND_ROWS, SHORTCUT_ROWS, type SettingEntry, type SettingsTab } from "./settingsRows";

const fromData = (rows: Row[], tab: SettingsTab, group?: string): SettingEntry[] =>
  rows.map((r) => ({ id: r.key, tab, group, label: r.label, hint: r.hint, keywords: r.tui ? ["TUI", "terminal app"] : undefined }));

const hand = (tab: SettingsTab, group?: string) => HAND_ROWS.filter((r) => r.tab === tab && (group === undefined || r.group === group));

let all: SettingEntry[] | null = null;

export function settingsEntries(): SettingEntry[] {
  all ??= [
    ...hand("Appearance"),
    ...fromData(TUI_APPEARANCE, "Appearance", "Terminal app"),
    ...fromData(SESSIONS, "Sessions", "Sessions"),
    ...hand("Sessions", "Finished threads"),
    ...hand("Sessions", "Thread rows"),
    ...fromData(WORKTREES, "Sessions", "Worktrees"),
    ...hand("Sessions", "Worktrees"),
    ...hand("Sessions", "Old worktrees"),
    ...hand("Sessions", "Drafting messages"),
    ...fromData(TUI_BEHAVIOUR, "Sessions", "Terminal app"),
    ...hand("Reading & previews"),
    ...hand("Dispatch & automations"),
    ...fromData(AGENTS_HEAD, "Agents", "New tasks"),
    ...hand("Agents"),
    ...harnessRows().flatMap((h) => fromData(h.rows, "Agents", h.title)),
    ...hand("Quick commands"),
    ...hand("Leads"),
    ...hand("Projects"),
    ...hand("Machines"),
    ...fromData(MACHINE_ROWS, "Machines", "Over ssh"),
    ...hand("n8n"),
    ...hand("Updates"),
    ...hand("Notifications"),
    ...fromData(TUI_SOUNDS, "Notifications", "Terminal app"),
    ...hand("Privacy"),
    ...hand("Shortcuts"),
    ...SHORTCUT_ROWS,
    ...fromData(EXPERIMENTAL, "Experimental"),
  ];
  return all;
}

export const settingEntry = (id: string): SettingEntry | undefined => settingsEntries().find((e) => e.id === id);

/** Where a row sits, for a list of matches: "Agents › Codex". */
export const settingPlace = (e: SettingEntry) => (e.group && e.group !== e.label && e.group !== e.tab ? `${e.tab} › ${e.group}` : e.tab);
