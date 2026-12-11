// Every row in Settings, in the order Settings shows them: the rows declared
// as data in settings.ts (each by its key) and the ones written by hand
// (settingsRows.ts). Settings' search, ⌘K and links into Settings all read
// this one list.
import { AGENTS_HEAD, EXPERIMENTAL, GENERAL, harnessRows, SESSIONS, TUI_APPEARANCE, type Row } from "./settings";
import { HAND_ROWS, SHORTCUT_ROWS, type SettingEntry, type SettingsTab } from "./settingsRows";

const fromData = (rows: Row[], tab: SettingsTab, group?: string): SettingEntry[] =>
  rows.map((r) => ({ id: r.key, tab, group, label: r.label, hint: r.hint, keywords: r.tui ? ["TUI", "terminal app"] : undefined }));

const hand = (tab: SettingsTab) => HAND_ROWS.filter((r) => r.tab === tab);

let all: SettingEntry[] | null = null;

export function settingsEntries(): SettingEntry[] {
  all ??= [
    ...hand("Appearance"),
    ...fromData(TUI_APPEARANCE, "Appearance", "Terminal app"),
    ...fromData(GENERAL, "General"),
    ...hand("General"),
    ...fromData(SESSIONS, "Sessions"),
    ...fromData(AGENTS_HEAD, "Agents"),
    ...hand("Agents"),
    ...harnessRows().flatMap((h) => fromData(h.rows, "Agents", h.title)),
    ...hand("Leads"),
    ...hand("Project"),
    ...SHORTCUT_ROWS,
    ...fromData(EXPERIMENTAL, "Experimental"),
  ];
  return all;
}

export const settingEntry = (id: string): SettingEntry | undefined => settingsEntries().find((e) => e.id === id);

/** Where a row sits, for a list of matches: "Agents › Codex". */
export const settingPlace = (e: SettingEntry) => (e.group && e.group !== e.label ? `${e.tab} › ${e.group}` : e.tab);
