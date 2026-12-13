// The parts every Settings row is made of: the row itself, with its changed
// dot and ↺ (settingsChanged.ts), the card a group of rows sits in, and the
// switch and text field most rows use. Kept apart from Settings.tsx so the
// rows in SettingsMore.tsx and elsewhere import them without a cycle.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { value, type Row, type Settings } from "../nebula/settings";
import { settingEntry } from "../nebula/settingsIndex";

/** The rows changed from their defaults, and putting one back. */
export const ChangedRows = createContext<{ changed: Set<string>; reset: (id: string) => void }>({
  changed: new Set(),
  reset: () => {},
});

/** One row of Settings, by the id search, ⌘K and links open it by
 *  (settingsRows.ts). Changed from its default, its label gets a dot and the
 *  row a ↺ that shows on hover or focus. */
export function Setting({ id, stack, search, children }: { id: string; stack?: boolean; search?: string; children: ReactNode }) {
  const { changed, reset } = useContext(ChangedRows);
  const on = changed.has(id);
  const label = settingEntry(id)?.label ?? "this setting";
  return (
    <div className={`setting${stack ? " setting-stack" : ""}${on ? " is-changed" : ""}`} data-setting={id} data-search={search}>
      {children}
      {on && (
        <button
          type="button"
          className="setting-reset"
          onClick={(e) => {
            // The ↺ goes once the row is back at its default: keep the focus in the row.
            const row = e.currentTarget.closest<HTMLElement>(".setting");
            reset(id);
            requestAnimationFrame(() => row?.querySelector<HTMLElement>("input, select, textarea, button:not(.setting-reset)")?.focus());
          }}
          title="Reset to default"
          aria-label={`Reset ${label} to default`}
        >
          ↺
        </button>
      )}
    </div>
  );
}

// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): components/settings/section-layout/SettingsGroup.tsx
/** A group of rows in a rounded card, its title above it. */
export function Group({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      {title && (
        <h2>
          {title}
          {note && <span className="settings-note">{note}</span>}
        </h2>
      )}
      <div className="settings-card">
        <div className="settings-card-body">{children}</div>
      </div>
    </section>
  );
}

export function Rows({ rows, settings, save }: { rows: Row[]; settings: Settings; save: (k: string, v: unknown) => void }) {
  return (
    <div className="settings-rows">
      {rows.map((row) => (
        <SettingRow key={row.key} row={row} v={value(settings, row)} save={save} />
      ))}
    </div>
  );
}

function SettingRow({ row, v, save }: { row: Row; v: unknown; save: (k: string, v: unknown) => void }) {
  const id = `set-${row.key}`;
  return (
    <Setting id={row.key}>
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>
          {row.label}
          {row.tui && <span className="setting-tag">TUI</span>}
        </label>
        <span className="setting-hint">{row.hint}</span>
      </div>
      {row.type === "bool" ? (
        <Switch id={id} on={row.invert ? !v : !!v} onChange={(on) => save(row.key, row.invert ? !on : on)} />
      ) : row.type === "choice" ? (
        <select id={id} className="setting-input" value={String(v)} onChange={(e) => save(row.key, e.target.value)}>
          {/* A value set by hand, or by a newer TUI, still shows as itself. */}
          {!row.options.includes(String(v)) && <option value={String(v)}>{String(v)}</option>}
          {row.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : (
        <TextSetting
          id={id}
          value={String(v ?? "")}
          placeholder={row.placeholder}
          suggestions={row.suggestions}
          // Cleared means the default: for model and effort that's the TUI's
          // "default", not an empty string it would treat as a name.
          onCommit={(t) => save(row.key, t === "" && row.def === "default" ? "default" : t)}
        />
      )}
    </Setting>
  );
}

export function Switch({ id, on, onChange }: { id: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" id={id} role="switch" aria-checked={on} className={`switch${on ? " is-on" : ""}`} onClick={() => onChange(!on)}>
      <span className="switch-knob" aria-hidden />
    </button>
  );
}

/** A typed value, saved when you press Enter or leave the field. */
export function TextSetting({
  id,
  value: initial,
  placeholder,
  suggestions,
  onCommit,
}: {
  id: string;
  value: string;
  placeholder?: string;
  suggestions?: string[];
  onCommit: (v: string) => void;
}) {
  const [text, setText] = useState(initial);
  useEffect(() => setText(initial), [initial]);
  // Escape puts the text back; the blur it causes mustn't save what was typed.
  const dropped = useRef(false);
  const commit = () => {
    if (!dropped.current && text !== initial) onCommit(text.trim());
    dropped.current = false;
  };
  return (
    <>
      <input
        id={id}
        className="setting-input"
        value={text}
        placeholder={placeholder}
        spellCheck={false}
        list={suggestions ? `${id}-list` : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            dropped.current = true;
            setText(initial);
            e.currentTarget.blur();
          }
        }}
      />
      {suggestions && (
        <datalist id={`${id}-list`}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </>
  );
}
