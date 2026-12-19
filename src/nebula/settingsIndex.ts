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
    ...hand("Notifications"),
    ...hand("Shortcuts"),
    ...SHORTCUT_ROWS,
    ...hand("Privacy"),
    ...hand("Updates"),
    ...fromData(SESSIONS, "Sessions", "Sessions"),
    ...hand("Sessions", "Threads"),
    ...fromData(WORKTREES, "Sessions", "Worktrees"),
    ...hand("Sessions", "Worktrees"),
    ...hand("Sessions", "Drafting messages"),
    ...hand("Reading & previews"),
    ...fromData(AGENTS_HEAD, "Agents", "New tasks"),
    ...harnessRows().flatMap((h) => fromData(h.rows, "Agents", h.title)),
    ...hand("Agents"),
    ...hand("Dispatch & automations"),
    ...hand("Leads"),
    ...hand("Quick commands"),
    ...hand("Machines"),
    ...fromData(MACHINE_ROWS, "Machines", "Over ssh"),
    ...hand("n8n"),
    ...fromData(TUI_APPEARANCE, "Terminal app", "How it looks"),
    ...fromData(TUI_BEHAVIOUR, "Terminal app", "How it behaves"),
    ...fromData(TUI_SOUNDS, "Terminal app", "Sounds"),
    ...fromData(EXPERIMENTAL, "Experimental"),
    ...hand("Projects"),
  ];
  return all;
}

export const settingEntry = (id: string): SettingEntry | undefined => settingsEntries().find((e) => e.id === id);

/** Where a row sits, for a list of matches: "Agents › Codex". */
export const settingPlace = (e: SettingEntry) => (e.group && e.group !== e.label && e.group !== e.tab ? `${e.tab} › ${e.group}` : e.tab);
