// The list down Settings' side: the search box, Show changed only, and the
// sections under their headings, each with how many of its rows you've
// changed (or, while filtering, how many match). Narrow, the list gives way
// to a select of the same sections (styles.css, `.settings` container).
import type { ReactNode } from "react";
import { SETTINGS_NAV, type SettingsTab } from "../nebula/settingsRows";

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
}) {
  const { tab, filtering, scope, found, changed } = p;
  const total = Object.values(changed).reduce((a, b) => a + b, 0);
  const count = (t: SettingsTab) => (filtering ? (found?.[t] ?? 0) : (changed[t] ?? 0));
  const isOn = (t: SettingsTab) => (filtering ? scope === t : tab === t);
  return (
    <nav className="settings-tabs" aria-label="Settings sections">
      <div className="settings-find">
        {p.field}
        <button
          type="button"
          className={`settings-changed-only${p.changedOnly ? " is-on" : ""}`}
          aria-pressed={p.changedOnly}
          disabled={!p.changedOnly && total === 0}
          title={total === 0 ? "Every setting is at its default" : "Show only the settings you've changed"}
          onClick={p.onChangedOnly}
        >
          Show changed only
          {total > 0 && <span className="settings-changed-total">{total}</span>}
        </button>
      </div>
      <select
        className="setting-input settings-section-pick"
        aria-label="Settings section"
        value={filtering ? (scope ?? "") : tab}
        onChange={(e) => (e.target.value ? p.onOpen(e.target.value as SettingsTab) : p.onShowAll())}
      >
        {filtering && <option value="">Every section</option>}
        {SETTINGS_NAV.map((g) => (
          <optgroup key={g.title} label={g.title}>
            {g.tabs.map((t) => (
              <option key={t} value={t}>
                {t}
                {count(t) > 0 ? (filtering ? ` (${count(t)})` : ` (${count(t)} changed)`) : ""}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <div className="settings-nav-list">
        {SETTINGS_NAV.map((g) => (
          <div key={g.title} className="settings-nav-group" role="group" aria-label={g.title}>
            <h3 className="settings-nav-head" aria-hidden>
              {g.title}
            </h3>
            {g.tabs.map((t) => {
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
                  {t}
                  {filtering
                    ? n > 0 && <span className="settings-tab-count">{n}</span>
                    : n > 0 && (
                        <span className="settings-tab-changed">
                          {n}
                          <span className="sr-only"> changed</span>
                        </span>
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
