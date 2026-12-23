// Settings' search box and the list of matching rows under it, Escape's
// order, and taking Settings to one row (openSettings). Kept out of
// Settings.tsx so that file doesn't grow.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { escapeStep, filterSettings, markWords, matches, rankSettings, searchWords } from "../nebula/settingsSearch";
import { settingEntry, settingPlace, settingsEntries } from "../nebula/settingsIndex";
import { projectRowPlace } from "../nebula/settingsRows";
import { SETTINGS_TABS, settingsTabOf, type SettingEntry, type SettingsTab } from "../nebula/settingsRows";
import { goToRow } from "../nebula/settingsTarget";
import { openSettings, setState, useAppState } from "../nebula/store";

/** Matches listed under the box at most; the pane shows them all. */
const LISTED = 40;
/** Projects listed above them, and what marks one's id. */
const PAGES = 5;
const PAGE = "page:";

/** What's open over Settings and owns Escape: a menu, a dialog, a popover.
 *  One left open in the view under Settings (inert there) doesn't count. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"]';
const overlayOpen = () => [...document.querySelectorAll(OVERLAY)].some((el) => !el.closest("[inert]"));

/** Whether Escape may take the focus off a row's field: a picker or a
 *  slider, or a number box nothing has been typed in (leaving it saves what
 *  it holds). A box of text keeps it, as before. */
function letsGo(t: EventTarget | null): boolean {
  if (t instanceof HTMLSelectElement) return true;
  if (!(t instanceof HTMLInputElement)) return false;
  if (["range", "checkbox", "radio", "time", "color"].includes(t.type)) return true;
  return t.type === "number" && t.value === t.defaultValue;
}

export function useSettingsFind({
  pane,
  body,
  ready,
  changed,
  projects,
  projectName,
}: {
  pane: RefObject<HTMLDivElement | null>;
  body: RefObject<HTMLDivElement | null>;
  ready: boolean;
  /** The rows changed from their defaults, for Show changed only. */
  changed: Set<string>;
  /** The project pages, found by their project's name. */
  projects: { key: string; name: string }[];
  /** The project whose page a project's row opens at, by name. */
  projectName?: string;
}) {
  const { settingsTab, settingsRow, settingsProject } = useAppState();
  const tab = settingsTabOf(settingsTab);
  const [query, setQuery] = useState("");
  const [changedOnly, setChangedOnly] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState(0);
  /** The tab clicked while searching: only its matches show. */
  const [scope, setScope] = useState<SettingsTab | null>(null);
  const [found, setFound] = useState<Record<string, number> | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const words = searchWords(query);
  const searching = words.length > 0;
  /** Every section on screen at once, narrowed by the search, Show changed only, or both. */
  const filtering = searching || changedOnly;
  const wordsKey = words.join(" ");
  const only = changedOnly ? changed : null;
  const onlyKey = only ? [...only].sort().join(" ") : "";

  const matched = useMemo(() => (searching ? rankSettings(query, settingsEntries()) : []), [wordsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(
    () => (scope ? matched.filter((e) => e.tab === scope) : matched).filter((e) => !only || only.has(e.id)).slice(0, LISTED),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [matched, scope, onlyKey],
  );
  // A project's name leads to its page, ahead of the rows.
  const pages: SettingEntry[] =
    searching && !only && (!scope || scope === "Projects")
      ? projects.filter((p) => matches(p.name, words)).slice(0, PAGES).map((p) => ({ id: PAGE + p.key, tab: "Projects", label: p.name }))
      : [];
  const listed = [...pages, ...rows];

  // Every tab is on screen while filtering; hide what doesn't match, and again
  // when a section's own content changes (a lead starting, a version loading).
  useLayoutEffect(() => {
    const root = pane.current;
    if (!root || !filtering || !ready) {
      markWords(root ?? document.body, []);
      setFound(null);
      return;
    }
    const run = () => {
      // A match folded away under a switch that's off shows as that switch.
      const ids = new Set(matched.map((e) => (e.parent && !root.querySelector(`[data-setting='${e.id}']`) ? e.parent : e.id)));
      const counts = filterSettings(root, words, ids, only ?? undefined);
      markWords(root, words);
      setFound((was) => (was && SETTINGS_TABS.every((t) => was[t] === counts[t]) ? was : counts));
    };
    run();
    const watch = new MutationObserver(run);
    watch.observe(root, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wordsKey, ready, filtering, onlyKey]);
  useEffect(() => () => markWords(document.body, []), []);

  // Taken to a row: out of the search and the filter first (its rows are
  // about to be replaced by the tab's), onto its tab (the store set it), and
  // there once it's on screen.
  const going = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!settingsRow || !pane.current) return;
    setListOpen(false);
    if (filtering) {
      setQuery("");
      setScope(null);
      setChangedOnly(false);
      return;
    }
    setState({ settingsRow: null });
    going.current?.();
    going.current = goToRow(pane.current, settingsRow.id, settingEntry(settingsRow.id)?.parent);
  }, [settingsRow, filtering, pane]);
  useEffect(() => () => going.current?.(), []);

  // Another project's page asked for from outside (⌘1–9, a link): show it,
  // in place of the matches.
  const pageAsked = useRef(settingsProject);
  useEffect(() => {
    if (pageAsked.current === settingsProject) return;
    pageAsked.current = settingsProject;
    setQuery("");
    setScope(null);
    setChangedOnly(false);
  }, [settingsProject]);

  const openRow = (e: SettingEntry | undefined) => {
    if (!e) return;
    if (!e.id.startsWith(PAGE)) return openSettings({ tab: e.tab, row: e.id });
    setQuery("");
    setScope(null);
    setListOpen(false);
    openSettings({ tab: "Projects", project: e.id.slice(PAGE.length) });
  };

  // Focus starts in the box, so typing searches and no key reaches a terminal;
  // opened at a row, on that row's control (goToRow).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void (!settingsRow && box.current?.focus({ preventScroll: true })), []);

  const shown = listOpen && searching && listed.length > 0;
  const state = useRef({ listOpen: shown, query });
  state.current = { listOpen: shown, query };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && !e.altKey && !e.ctrlKey && e.key === "f") {
        e.preventDefault();
        box.current?.select();
        return;
      }
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      const t = e.target;
      const inField = t !== box.current && (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement);
      const step = escapeStep({ overlay: overlayOpen(), inField, ...state.current });
      // A field you were taken to (goToRow) lets go, so the next Escape closes
      // Settings (letsGo). A text row puts its own text back and lets go by
      // itself (SettingsKit.tsx TextSetting).
      // The keyboard goes back to the search box, where typing searches and Escape closes.
      if (step === "ignore" && inField && !overlayOpen() && document.activeElement === t && letsGo(t)) box.current?.focus({ preventScroll: true });
      if (step === "ignore") return;
      e.preventDefault();
      if (step === "close-list") setListOpen(false);
      else if (step === "clear") {
        setQuery("");
        setScope(null);
      } else setState({ view: "sessions" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openTab = (t: SettingsTab) => {
    setState({ settingsTab: t });
    if (!filtering) return;
    // Filtering, a tab narrows the matches to its own; clicked again, every tab's.
    setScope((s) => (s === t ? null : t));
    setActive(0);
  };

  const field = (
    <SearchBox
      box={box}
      body={body}
      query={query}
      listed={listed}
      open={shown}
      active={Math.min(active, Math.max(0, listed.length - 1))}
      onQuery={(q) => {
        setQuery(q);
        setActive(0);
        setListOpen(true);
        if (!searchWords(q).length && !changedOnly) setScope(null);
      }}
      onActive={setActive}
      onOpenList={() => setListOpen(true)}
      onCloseList={() => setListOpen(false)}
      onPick={openRow}
      projectName={projectName}
    />
  );
  const toggleChangedOnly = () => {
    if (changedOnly && !searching) setScope(null);
    setChangedOnly(!changedOnly);
  };
  return { tab, query, searching, filtering, changedOnly, toggleChangedOnly, found, pages: pages.length, scope, openTab, field, showAll: () => setScope(null) };
}

/** Where a match is, under its name. Two rows can share a name (Permissions:
 *  every project's default, and one project's own), so a project's row says
 *  whose it is: "storefront › Permissions and checks". */
const hitPlace = (e: SettingEntry, project?: string) => projectRowPlace(e, project) ?? settingPlace(e);

function SearchBox(p: {
  box: RefObject<HTMLInputElement | null>;
  body: RefObject<HTMLDivElement | null>;
  query: string;
  listed: SettingEntry[];
  open: boolean;
  active: number;
  onQuery: (q: string) => void;
  onActive: (i: number) => void;
  onOpenList: () => void;
  onCloseList: () => void;
  onPick: (e: SettingEntry | undefined) => void;
  projectName?: string;
}) {
  const { box, body, listed, open, active } = p;
  const list = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState({ top: 0, left: 0, width: 212 });
  // Under the box, over the tabs and the pane: the nav scrolls and the box
  // sticks to its top, so the list is the body's own child (a portal) and
  // neither crops it nor scrolls sideways to show it.
  useLayoutEffect(() => {
    if (!open || !box.current || !body.current) return;
    const r = box.current.getBoundingClientRect();
    const b = body.current.getBoundingClientRect();
    // As wide as the box, and on into the page's own margin where there is
    // one (a wide window), but never over the matches the page shows.
    const pane = body.current.querySelector<HTMLElement>(".settings-pane");
    const room = pane ? pane.getBoundingClientRect().left + parseFloat(getComputedStyle(pane).paddingLeft) - r.left - 12 : 0;
    setAt({ top: r.bottom - b.top + 4, left: r.left - b.left, width: Math.max(r.width, Math.min(380, room)) });
  }, [open, box, body]);
  // Kept in view by the list's own scroll: scrollIntoView would move the nav too.
  useEffect(() => {
    const ul = list.current;
    const on = ul?.querySelector<HTMLElement>(".is-active");
    if (!ul || !on) return;
    if (on.offsetTop < ul.scrollTop) ul.scrollTop = on.offsetTop - 4;
    else if (on.offsetTop + on.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = on.offsetTop + on.offsetHeight - ul.clientHeight + 4;
  }, [active, open]);
  const optId = (e: SettingEntry) => `settings-hit-${e.id}`;
  return (
    <>
      <input
        ref={box}
        type="search"
        className="setting-input settings-search"
        placeholder="Search settings"
        aria-label="Search settings"
        title="Search every tab (⌘F)"
        role="combobox"
        aria-expanded={open}
        aria-controls="settings-hits"
        aria-autocomplete="list"
        aria-activedescendant={open && listed[active] ? optId(listed[active]) : undefined}
        value={p.query}
        spellCheck={false}
        onChange={(e) => p.onQuery(e.target.value)}
        onBlur={p.onCloseList}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            // Nothing to pick from: ↓ goes on down into the sections (SettingsNav.tsx).
            if (!listed.length && e.key === "ArrowDown" && !p.query) {
              const tabs = body.current?.querySelector<HTMLElement>(".settings-nav-list");
              const to = tabs?.querySelector<HTMLElement>(".settings-tab.is-on") ?? tabs?.querySelector<HTMLElement>(".settings-tab");
              if (to) {
                e.preventDefault();
                to.focus();
              }
              return;
            }
            if (!listed.length) return;
            e.preventDefault();
            if (!open) return p.onOpenList();
            const step = e.key === "ArrowDown" ? 1 : -1;
            p.onActive((active + step + listed.length) % listed.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            p.onPick(listed[active]);
          }
        }}
      />
      {open && listed.length > 0 && body.current && createPortal(
        <ul ref={list} id="settings-hits" className="settings-hits" role="listbox" aria-label="Matching settings" style={at}>
          {listed.map((e, i) => (
            <li
              key={e.id}
              id={optId(e)}
              role="option"
              aria-selected={i === active}
              className={`settings-hit${i === active ? " is-active" : ""}`}
              // Keep the focus in the box: a click picks, it doesn't blur.
              onMouseDown={(ev) => ev.preventDefault()}
              onMouseMove={() => i !== active && p.onActive(i)}
              onClick={() => p.onPick(e)}
            >
              <span className="settings-hit-label">{e.label}</span>
              <span className="settings-hit-place">{hitPlace(e, p.projectName)}</span>
              {e.shortcut && e.keywords?.[0] && <kbd>{e.keywords[0]}</kbd>}
            </li>
          ))}
        </ul>,
        body.current,
      )}
    </>
  );
}
