// The parts every Settings row is made of: the row itself, with its changed
// dot and ↺ (settingsChanged.ts), the card a group of rows sits in, and the
// switch and text field most rows use. Kept apart from Settings.tsx so the
// rows in SettingsMore.tsx and elsewhere import them without a cycle.
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { value, type Row, type Settings } from "../nebula/settings";
import { settingEntry } from "../nebula/settingsIndex";
import { whereLabel } from "../nebula/settingsWhere";

/** The rows changed from their defaults, and putting one back. */
export const ChangedRows = createContext<{ changed: Set<string>; reset: (id: string) => void }>({
  changed: new Set(),
  reset: () => {},
});

/** This machine's name and the others listed (Settings › Machines), for the
 *  rows that don't cover them all (settingsWhere.ts). */
export const Machines = createContext<{ here: string; others: readonly string[] }>({ here: "This Mac", others: [] });

/** The row a label is in, by its id. */
const RowId = createContext("");

/** After a row's name, where it applies when that isn't every machine you
 *  have: "This Mac only", "pc has its own". Nothing with one machine. */
export function Where() {
  const m = useContext(Machines);
  const text = whereLabel(useContext(RowId), m.here, m.others);
  return text ? <span className="machine-tag setting-where">{text}</span> : null;
}

/** A row's first control: not a button in its text, nor its ↺. */
const controlOf = (row: HTMLElement) =>
  [...row.querySelectorAll<HTMLElement>("input, select, textarea, button")].find((c) => !c.closest(".setting-text") && !c.classList.contains("setting-reset"));

/** One row of Settings, by the id search, ⌘K and links open it by
 *  (settingsRows.ts). Its text is on the left and its control on the right;
 *  `stack` puts a control that needs the width under the text, `sub` sets a
 *  row in under the switch that shows it, and `cell` is one control in a
 *  table (SettingsHarness.tsx), its label kept for screen readers. Changed
 *  from its default, its label gets a dot and the row a ↺ that shows on
 *  hover or focus, in the card's own margin so controls still line up. */
export function Setting({ id, stack, sub, cell, search, children }: { id: string; stack?: boolean; sub?: boolean; cell?: boolean; search?: string; children: ReactNode }) {
  const { changed, reset } = useContext(ChangedRows);
  const on = changed.has(id);
  const entry = settingEntry(id);
  // In a table a row goes by what it belongs to as well: "Codex model".
  const label = entry ? (cell ? `${entry.group} ${entry.label.toLowerCase()}` : entry.label) : "this setting";
  const hintId = useId();
  const row = useRef<HTMLDivElement>(null);
  // A hand-written row's hint, tied to its control for screen readers, as
  // the data rows (SettingRow) tie theirs: an id on the hint, and the row's
  // first control outside its text described by it, once. A stacked row or
  // one holding a list (leads, machines, devices) is left alone, so its
  // hint isn't read again on every item.
  useEffect(() => {
    const el = row.current;
    if (!el || stack || el.querySelector("ul, ol, table")) return;
    const hint = el.querySelector<HTMLElement>(":scope > .setting-text > .setting-hint");
    if (!hint) return;
    if (!hint.id) hint.id = hintId;
    const control = controlOf(el);
    if (control && !control.hasAttribute("aria-describedby")) control.setAttribute("aria-describedby", hint.id);
  }, [stack, hintId]);
  return (
    <div
      ref={row}
      className={`setting${stack ? " setting-stack" : ""}${sub ? " setting-sub" : ""}${cell ? " setting-cell" : ""}${on ? " is-changed" : ""}`}
      data-setting={id}
      data-search={search}
    >
      {sub && entry?.parent && <span className="setting-parent">{settingEntry(entry.parent)?.label}</span>}
      <RowId.Provider value={id}>
        <RowLabel.Provider value={label}>{children}</RowLabel.Provider>
      </RowId.Provider>
      {on && (
        <button
          type="button"
          className="setting-reset"
          onClick={(e) => {
            // The ↺ goes once the row is back at its default: keep the focus in the row.
            const row = e.currentTarget.closest<HTMLElement>(".setting");
            reset(id);
            requestAnimationFrame(() => (row ? controlOf(row) : undefined)?.focus());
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

/** The row's name, for what's inside it to be called by. */
const RowLabel = createContext("this setting");

/** The rest of a hint: a row says what it does in a line, and what else
 *  there is to know waits behind More. Search reads it and shows it. */
export function More({ children }: { children: ReactNode }) {
  const label = useContext(RowLabel);
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* A word joiner: More stays on the line of the word before it. */}
      {"\u2060"}
      <span className="setting-hint-more" hidden={!open}>
        {children}{" "}
      </span>
      <button type="button" className="setting-more-btn" aria-expanded={open} aria-label={`${open ? "Less" : "More"} about ${label}`} onClick={() => setOpen(!open)}>
        {open ? "Less" : "More"}
      </button>
    </>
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

/** One row declared as data; with `of` ("Codex"), one control in a table,
 *  named for what it belongs to. */
export function SettingRow({ row, v, save, of }: { row: Row; v: unknown; save: (k: string, v: unknown) => void; of?: string }) {
  const id = `set-${row.key}`;
  const hint = `${id}-hint`;
  return (
    <Setting id={row.key} cell={!!of}>
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>
          {of && <span className="setting-of">{of}: </span>}
          {row.label} <Where />
        </label>
        <span className="setting-hint" id={hint}>
          {row.hint}
        </span>
      </div>
      {row.type === "bool" ? (
        <Switch id={id} describedBy={hint} on={row.invert ? !v : !!v} onChange={(on) => save(row.key, row.invert ? !on : on)} />
      ) : row.type === "choice" ? (
        <select id={id} aria-describedby={hint} className="setting-input" value={String(v)} onChange={(e) => save(row.key, e.target.value)}>
          {/* A value set by hand, or by a newer TUI, still shows as itself. */}
          {!row.options.includes(String(v)) && <option value={String(v)}>{String(v)}</option>}
          {row.options.map((o) => (
            <option key={o} value={o}>
              {row.labels?.[o] ?? o}
            </option>
          ))}
        </select>
      ) : (
        <TextSetting
          id={id}
          describedBy={hint}
          value={v === "default" && row.def === "default" ? "" : String(v ?? "")}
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

export function Switch({ id, on, onChange, describedBy }: { id: string; on: boolean; onChange: (on: boolean) => void; describedBy?: string }) {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={on}
      aria-describedby={describedBy}
      className={`switch${on ? " is-on" : ""}`}
      onClick={() => onChange(!on)}
    >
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
  describedBy,
  wide,
  label,
  onCommit,
}: {
  id: string;
  /** Under its row, across it: a command, in the terminal's type. */
  wide?: boolean;
  /** Its name, when no label names it. */
  label?: string;
  /** The hint's id, for screen readers. */
  describedBy?: string;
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
        aria-describedby={describedBy}
        aria-label={label}
        className={`setting-input${wide ? " setting-wide" : ""}`}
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
