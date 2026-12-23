/** Search in Settings: which rows a query keeps, and the ranked list of rows
 *  to jump to. The view renders every tab while searching and this hides the
 *  rows that don't match, by their own text or by their entry in the index
 *  (settingsRows.ts), which also ranks them for the list and ⌘K. */
import type { SettingEntry } from "./settingsRows.ts";

/** Words people type for the keys the Shortcuts tab writes as symbols. */
const KEY_WORDS: Record<string, string> = {
  cmd: "⌘",
  command: "⌘",
  shift: "⇧",
  opt: "⌥",
  option: "⌥",
  alt: "⌥",
  ctrl: "⌃",
  control: "⌃",
  enter: "↵",
  return: "↵",
};

/** The order macOS writes modifiers in: ⌃⌥⇧⌘. */
const MOD_ORDER = "⌃⌥⇧⌘";

/** The query's words, lowercased; empty when there's nothing to search. Key
 *  names before a single key make one combo, so "cmd shift m" is ⇧⌘m; key
 *  names before anything else stay words ("command palette"). */
export function searchWords(query: string): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let mods: string[] = [];
  for (const w of words) {
    const sym = KEY_WORDS[w];
    if (sym && sym !== "↵") {
      mods.push(w);
      continue;
    }
    if (mods.length && [...w].length === 1) {
      const syms = [...new Set(mods.map((m) => KEY_WORDS[m]))];
      out.push(syms.sort((a, b) => MOD_ORDER.indexOf(a) - MOD_ORDER.indexOf(b)).join("") + w);
    } else out.push(...mods, w);
    mods = [];
  }
  return [...out, ...mods];
}

const WORD_CHAR = /[\p{L}\p{N}]/u;
const startsWord = (w: string) => WORD_CHAR.test(w[0]);

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether `phrase` starts a word in `text` (a symbol, anywhere). */
const startsWordAt = (text: string, phrase: string) =>
  startsWord(phrase) ? new RegExp(`(^|[^\\p{L}\\p{N}])${escape(phrase)}`, "u").test(text) : text.includes(phrase);

/** Whether every word starts a word somewhere in the text ("tag" finds
 *  tagging, not "stage"); a key combo or symbol is found anywhere. A key name
 *  on its own ("cmd") finds its symbol as well as the word. */
export function matches(text: string, words: string[]): boolean {
  const t = text.toLowerCase();
  return words.every((w) => {
    if (!startsWord(w)) return t.includes(w);
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escape(w)}`, "u").test(t)) return true;
    const sym = KEY_WORDS[w];
    return sym !== undefined && t.includes(sym);
  });
}

const HIDE = "data-search-hidden";

/** What search doesn't read in a row: the word on a hint's More, and a live
 *  reading that isn't about the setting ("Memory 6 GB free" under a
 *  machine's name, which "run free" would find). */
const UNREAD = ".setting-more-btn, [data-search-skip]";

/** Text under `el` as you'd read it. */
function textOf(el: Element): string {
  let out = el.textContent ?? "";
  for (const b of el.querySelectorAll(UNREAD)) out = out.replace(b.textContent ?? "", "");
  return out;
}

/** Hides the rows under `root` that don't match, and the groups and tabs left
 *  empty, then counts what's left in each tab (`[data-settings-tab]`). A row
 *  is a `.setting` or `.shortcut`, read with its group's and tab's names and
 *  any `data-search` words, so "dispatch router" finds Router. Given `only`
 *  (Show changed only), a row outside it is hidden whatever it says. */
export function filterSettings(root: HTMLElement, words: string[], alsoIds: Set<string> = new Set(), only?: Set<string>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const section of root.querySelectorAll<HTMLElement>("[data-settings-tab]")) {
    const tab = section.dataset.settingsTab ?? "";
    let shown = 0;
    for (const row of section.querySelectorAll<HTMLElement>(".setting, .shortcut")) {
      const group = row.closest(".settings-group")?.querySelector("h2")?.textContent ?? "";
      const own = textOf(row.querySelector(".setting-text") ?? row);
      const id = row.dataset.setting ?? "";
      const hit = (matches(`${tab} ${group} ${own} ${row.dataset.search ?? ""}`, words) || alsoIds.has(id)) && (!only || only.has(id));
      row.toggleAttribute(HIDE, !hit);
      if (hit) shown++;
    }
    for (const group of section.querySelectorAll<HTMLElement>(".settings-group")) {
      group.toggleAttribute(HIDE, !group.querySelector(`:is(.setting, .shortcut):not([${HIDE}])`));
    }
    section.toggleAttribute(HIDE, shown === 0);
    counts[tab] = shown;
  }
  return counts;
}

/** Marks the query's words in the rows left showing, where the CSS Custom
 *  Highlight API is there (WebKit has it); elsewhere nothing is marked. */
export function markWords(root: HTMLElement, words: string[]) {
  const reg = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
  const Hl = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (!reg || !Hl) return;
  reg.delete("settings-search");
  if (!words.length) return;
  const ranges: Range[] = [];
  const spots = root.querySelectorAll<HTMLElement>(
    `:is(.setting:not([${HIDE}]) .setting-text, .shortcut:not([${HIDE}]), .settings-group:not([${HIDE}]) > h2)`,
  );
  for (const spot of spots) {
    const walk = document.createTreeWalker(spot, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.parentElement?.closest(UNREAD)) continue;
      const text = (n.textContent ?? "").toLowerCase();
      for (const w of words) {
        for (let at = text.indexOf(w); at >= 0; at = text.indexOf(w, at + w.length)) {
          if (startsWord(w) && at > 0 && WORD_CHAR.test(text[at - 1])) continue;
          const r = document.createRange();
          r.setStart(n, at);
          r.setEnd(n, at + w.length);
          ranges.push(r);
        }
      }
    }
  }
  reg.set("settings-search", new Hl(...ranges));
}

// ---- ranking ----
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): components/settings/search/settings-search.ts

/** Where the query landed, best first: the tab's name, the row's label, its
 *  group's name, its hint, then the words it's also known by. Within each:
 *  the whole field, its start, a word in it, then all the words somewhere. */
const FIELD_SCORE = { tab: 900, label: 700, group: 600, hint: 500, keywords: 300 } as const;
/** Every word is in the row, but no one field has them all. */
const SPREAD_SCORE = 100;

function fieldScore(value: string | undefined, phrase: string, words: string[], base: number): number {
  if (!value) return 0;
  const v = value.toLowerCase();
  if (v === phrase) return base;
  if (v.startsWith(phrase)) return base - 50;
  if (startsWordAt(v, phrase)) return base - 100;
  if (matches(v, words)) return base - 150;
  return 0;
}

/** How well `query` finds `entry`; 0 when it doesn't. */
export function scoreSetting(query: string, entry: SettingEntry): number {
  const words = searchWords(query);
  if (!words.length) return 0;
  const keywords = entry.keywords ?? [];
  if (!matches([entry.tab, entry.group, entry.label, entry.hint, ...keywords].join(" "), words)) return 0;
  const phrase = words.join(" ");
  return Math.max(
    fieldScore(entry.tab, phrase, words, FIELD_SCORE.tab),
    fieldScore(entry.label, phrase, words, FIELD_SCORE.label),
    fieldScore(entry.group, phrase, words, FIELD_SCORE.group),
    fieldScore(entry.hint, phrase, words, FIELD_SCORE.hint),
    ...keywords.map((k) => fieldScore(k, phrase, words, FIELD_SCORE.keywords)),
    SPREAD_SCORE,
  );
}

/** The entries `query` finds, best first; ties keep their order in Settings. */
export function rankSettings<T extends SettingEntry>(query: string, entries: readonly T[]): T[] {
  return entries
    .map((entry, i) => ({ entry, i, score: scoreSetting(query, entry) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.entry);
}

// ---- Escape ----

/** What Escape does in Settings, nearest thing first: a menu, dialog or
 *  picker open over it keeps it, and so does a row's own field (it puts its
 *  text back); then the list of matches closes, then the search clears, then
 *  Settings closes. */
export function escapeStep(s: { overlay: boolean; inField: boolean; listOpen: boolean; query: string }): "ignore" | "close-list" | "clear" | "close" {
  if (s.overlay || s.inField) return "ignore";
  if (s.listOpen) return "close-list";
  if (s.query.trim()) return "clear";
  return "close";
}
