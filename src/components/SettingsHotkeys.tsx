// Settings › Shortcuts. From any app: the system-wide hotkeys desktop.ts
// registers. Quick entry's (S99) is recorded by pressing it, with an off
// switch beside it; quick capture's is picked from a short list. Then ⌘K's
// commands (SettingsDo.tsx) and the desktop app's own keys.
import { useEffect, useRef, useState } from "react";
import { SHORTCUTS, shortcutId } from "../nebula/settingsRows";
import { QUICK_CAPTURE_CHOICES, QUICK_CAPTURE_DEFAULT } from "../nebula/quickCapture";
import { hotkeyFromKeys, hotkeyLabel, QUICK_ENTRY_DEFAULT } from "../nebula/quickEntry";
import { recordingHotkey } from "../nebula/desktop";
import { useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { DoCommands } from "./SettingsDo";
import { Group, More, Setting, Switch } from "./SettingsKit";

/** Press the hotkey to set it. The ones in use are let go meanwhile, so
 *  pressing one records it rather than doing what it does. While recording it hears every key press in
 *  the window, not just the button's: WebKit on the Mac doesn't focus a
 *  button that's clicked. */
function HotkeyRecorder({ value, onChange }: { value: string; onChange: (hotkey: string) => void }) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    if (!recording) return;
    const stop = () => {
      setRecording(false);
      setError(null);
    };
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) return stop();
      const r = hotkeyFromKeys(e);
      if ("waiting" in r) return;
      if ("error" in r) return setError(r.error);
      stop();
      changed.current(r.hotkey);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", stop);
    recordingHotkey(true);
    return () => {
      recordingHotkey(false);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", stop);
    };
  }, [recording]);
  return (
    <span className="hotkey-rec">
      <button
        type="button"
        id="set-entry"
        className={`btn hotkey-rec-btn${recording ? " is-recording" : ""}`}
        aria-label={recording ? "Press the keys for Quick entry" : `Quick entry hotkey: ${hotkeyLabel(value)}. Click to change it.`}
        aria-describedby={error ? "set-entry-error" : undefined}
        onClick={() => {
          setError(null);
          setRecording((r) => !r);
        }}
      >
        {recording ? "Press the keys…" : hotkeyLabel(value)}
      </button>
      {error && (
        <span id="set-entry-error" className="hotkey-rec-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

function FromAnyApp() {
  const { prefs } = useAppState();
  const entry = prefs.quickEntry ?? QUICK_ENTRY_DEFAULT;
  return (
    <Group title="From any app">
      <Setting id="quick-entry">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-entry-on">
            Quick entry
          </label>
          <span className="setting-hint">
            A message box over any app: text the assistant, or start a task with @project.{" "}
            <More>To change the keys, click them and press new ones.</More>
          </span>
        </div>
        <span className="hotkey-controls">
          {entry !== "off" && <HotkeyRecorder value={entry} onChange={(quickEntry) => void savePrefs({ ...prefs, quickEntry })} />}
          <Switch
            id="set-entry-on"
            on={entry !== "off"}
            onChange={(on) => void savePrefs({ ...prefs, quickEntry: on ? QUICK_ENTRY_DEFAULT : "off" })}
          />
        </span>
      </Setting>
      <Setting id="quick-capture">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-capture">
            Quick capture hotkey
          </label>
          <span className="setting-hint">Starts a new task from any app: pick the project, type, done.</span>
        </div>
        <select
          id="set-capture"
          className="setting-input"
          value={prefs.quickCapture ?? QUICK_CAPTURE_DEFAULT}
          onChange={(e) => void savePrefs({ ...prefs, quickCapture: e.target.value })}
        >
          {QUICK_CAPTURE_CHOICES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </Setting>
    </Group>
  );
}

export function Shortcuts() {
  return (
    <>
      <FromAnyApp />
      <DoCommands />
      <Group title="Desktop app" note="the terminal app's are edited there">
        <dl className="shortcuts">
          {SHORTCUTS.map(([k, what]) => (
            <div key={k} className="shortcut" data-setting={shortcutId(k)}>
              <dt>
                <kbd>{k}</kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </Group>
    </>
  );
}
