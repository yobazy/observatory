// The list down Settings' side: the search box, Show changed only, and the
// sections under their headings, each with how many of its rows you've
// changed (or, while filtering, how many match). Narrow, the list gives way
// to a select of the same sections (styles.css, `.settings` container).
import { Fragment, useEffect, useRef, type ReactNode } from "react";
import { DEFAULTS_PAGE, SETTINGS_NAV, type SettingsTab } from "../nebula/settingsRows";
import { setState } from "../nebula/store";
import { SectionGlyph } from "./SettingsGlyphs";
import { useN8n } from "../nebula/n8nLoad";

/** The sections shown: n8n only where there's one to connect (a web
 *  build's serve older than S148 has none). */
const WITHOUT_N8N = SETTINGS_NAV.map((g) => ({ ...g, tabs: g.tabs.filter((t) => t !== "n8n") })).filter((g) => g.tabs.length);

/** A Projects page's value in the narrow select. */
const PAGE = "page:";

/** A section with rows you've changed: a dot, and how many on hover. */
export function ChangedDot({ n }: { n: number }) {
  return (
    <span className="settings-tab-changed" title={`${n} changed`}>
      <span className="sr-only">{n} changed</span>
    </span>
  );
}

export function SettingsNav(p: {
  field: ReactNode;
  tab: SettingsTab;
  filtering: boolean;
  scope: SettingsTab | null;
  /** Matches per section while filtering. */
  found: Record<string, number> | null;
  /** Changed rows per section. */
  changed: Record<string, number>;
  changedOnly: boolean;
  onChangedOnly: () => void;
  onOpen: (t: SettingsTab) => void;
  onShowAll: () => void;
  /** The entries under Projects (SettingsProjects.tsx ProjectsNav), shown in
   *  place of its one tab unless filtering, and the pages they open. */
  projects: ReactNode;
  projectList: { key: string; name: string }[];
  page: string;
}) {
  const { tab, filtering, scope, found, changed } = p;
  const NAV = useN8n().available ? SETTINGS_NAV : WITHOUT_N8N;
  const total = Object.values(changed).reduce((a, b) => a + b, 0);
  const count = (t: SettingsTab) => (filtering ? (found?.[t] ?? 0) : (changed[t] ?? 0));
  const isOn = (t: SettingsTab) => (filtering ? scope === t : tab === t);
  // Opened on a page further down the list (a project's, from its menu): show where you are.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => void nav.current?.querySelector(".settings-tab.is-on")?.scrollIntoView({ block: "nearest" }), [tab, p.page, filtering]);
  return (
    <nav ref={nav} className="settings-tabs" aria-label="Settings sections">
      <div className="settings-find">
        {p.field}
        <button
          type="button"
          className={`settings-changed-only${p.changedOnly ? " is-on" : ""}`}
          aria-pressed={p.changedOnly}
          disabled={!p.changedOnly && total === 0}
          title={total === 0 ? "Every setting is at its default" : p.changedOnly ? "Back to every setting" : "Show only the settings you've changed"}
          onClick={p.onChangedOnly}
        >
          Changed settings
          <span className="settings-changed-total">{total}</span>
        </button>
      </div>
      <select
        className="setting-input settings-section-pick"
        aria-label="Settings section"
        value={filtering ? (scope ?? "") : tab === "Projects" ? PAGE + p.page : tab}
        onChange={(e) => {
          const v = e.target.value;
          if (v.startsWith(PAGE)) setState({ settingsTab: "Projects", settingsProject: v.slice(PAGE.length) });
          else if (v) p.onOpen(v as SettingsTab);
          else p.onShowAll();
        }}
      >
        {filtering && <option value="">Every section</option>}
        {NAV.map((g) => (
          <optgroup key={g.title} label={g.title}>
            {g.tabs.map((t) =>
              t === "Projects" && !filtering ? (
                [{ key: DEFAULTS_PAGE, name: "Defaults for every project" }, ...p.projectList].map((x) => (
                  <option key={x.key} value={PAGE + x.key}>
                    {x.name}
                  </option>
                ))
              ) : (
                <option key={t} value={t}>
                  {t}
                  {count(t) > 0 ? (filtering ? ` (${count(t)})` : ` (${count(t)} changed)`) : ""}
                </option>
              ),
            )}
          </optgroup>
        ))}
      </select>
      <div
        className="settings-nav-list"
        // ↑ and ↓ walk the sections, and ↑ from the first goes back to the search box.
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>("button.settings-tab")];
          const i = tabs.indexOf(document.activeElement as HTMLElement);
          if (i < 0) return;
          e.preventDefault();
          const to = e.key === "ArrowDown" ? tabs[i + 1] : i === 0 ? nav.current?.querySelector<HTMLElement>(".settings-search") : tabs[i - 1];
          to?.focus();
        }}
      >
        {NAV.map((g) => (
          <div key={g.title} className="settings-nav-group" role="group" aria-label={g.title}>
            <h3 className="settings-nav-head" aria-hidden>
              {g.title}
            </h3>
            {g.tabs.map((t) => {
              if (t === "Projects" && !filtering) return <Fragment key={t}>{p.projects}</Fragment>;
              const n = count(t);
              const on = isOn(t);
              return (
                <button
                  key={t}
                  className={`settings-tab${on ? " is-on" : ""}${filtering && n === 0 ? " is-empty" : ""}`}
                  aria-current={on ? "page" : undefined}
                  title={filtering ? (on ? "Show every section's matches" : `Show only ${t}'s matches`) : undefined}
                  onClick={() => p.onOpen(t)}
                >
                  <span className="settings-tab-name">
                    <SectionGlyph tab={t} />
                    {t}
                  </span>
                  {filtering
                    ? n > 0 && <span className="settings-tab-count">{n}</span>
                    : n > 0 && (
                        <ChangedDot n={n} />
                      )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </nav>
  );
}
