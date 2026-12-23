// Small groups and rows of Settings: previews, the menu bar and the code
// editor. Moved out of Settings.tsx to keep it under the size ratchet.
import { useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { chosenEditor, useEditors } from "./Editor";
import { Group, More, Setting, Switch } from "./SettingsKit";

const PLACEMENTS = [
  { id: undefined, label: "Auto" },
  { id: "over", label: "Over the terminal" },
  { id: "beside", label: "Beside it" },
] as const;

const LINK_PLACES = [
  { here: false, label: "In your browser" },
  { here: true, label: "In a tab here" },
] as const;

/** Previews of files agents make (Preview.tsx): where they open, and what
 *  opens them. */
export function Previews() {
  const { prefs } = useAppState();
  const placement = prefs.previewPlacement;
  return (
    <Group title="Previews">
      <Setting id="preview-placement">
        <div className="setting-text">
          <span className="setting-label" id="preview-place-label">
            Open previews
          </span>
          <span className="setting-hint">
            Auto puts desktop images beside the thread, the rest over it. <More>A picture in a reply enlarges where it is.</More>
          </span>
        </div>
        <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="preview-place-label">
          {PLACEMENTS.map((p) => (
            <button
              key={p.id ?? "auto"}
              role="radio"
              aria-checked={placement === p.id}
              className={placement === p.id ? "is-on" : ""}
              onClick={() => void savePrefs({ ...prefs, previewPlacement: p.id })}
            >
              {p.label}
            </button>
          ))}
        </div>
      </Setting>
      <Setting id="preview-hover">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-preview-hover">
            Preview on hover
          </label>
          <span className="setting-hint">Resting the pointer on a path shows a small preview of the file.</span>
        </div>
        <Switch
          id="set-preview-hover"
          on={prefs.previewOnHover !== false}
          onChange={(on) => void savePrefs({ ...prefs, previewOnHover: on })}
        />
      </Setting>
      <Setting id="preview-shown-files">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-preview-shown">
            Open files agents show
          </label>
          <span className="setting-hint">
            When an agent runs <code>nebula open</code> on a file, it opens in the preview.
          </span>
        </div>
        <Switch
          id="set-preview-shown"
          on={prefs.previewShownFiles !== false}
          onChange={(on) => void savePrefs({ ...prefs, previewShownFiles: on })}
        />
      </Setting>
      <Setting id="dev-servers">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-dev-in-app">
            Open dev servers here
          </label>
          <span className="setting-hint">
            A dev server&apos;s address opens in the preview. Off, it opens in your browser.{" "}
            <More>In the preview, its errors are a click from the agent.</More>
          </span>
        </div>
        <Switch
          id="set-dev-in-app"
          on={prefs.devServersInApp !== false}
          onChange={(on) => void savePrefs({ ...prefs, devServersInApp: on })}
        />
      </Setting>
      <Setting id="web-links">
        <div className="setting-text">
          <span className="setting-label" id="web-links-label">
            Open web links
          </span>
          <span className="setting-hint">Where a link in a thread opens. Hold ⌥ for the other one, or right-click it.</span>
        </div>
        <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="web-links-label">
          {LINK_PLACES.map((p) => (
            <button
              key={p.label}
              role="radio"
              aria-checked={(prefs.webLinksInApp === true) === p.here}
              className={(prefs.webLinksInApp === true) === p.here ? "is-on" : ""}
              onClick={() => void savePrefs({ ...prefs, webLinksInApp: p.here })}
            >
              {p.label}
            </button>
          ))}
        </div>
      </Setting>
    </Group>
  );
}

/** Closing the window keeps the app in the menu bar (desktop.ts). */
export function MenuBar() {
  const { prefs } = useAppState();
  return (
    <Group title="Menu bar">
      <Setting id="menu-bar">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-menubar">
            Keep running in the menu bar
          </label>
          <span className="setting-hint">
            Closing the window hides it. The menu bar icon counts tasks waiting on you; ⌘Q quits.
          </span>
        </div>
        <Switch id="set-menubar" on={prefs.keepInMenuBar !== false} onChange={(on) => void savePrefs({ ...prefs, keepInMenuBar: on })} />
      </Setting>
    </Group>
  );
}

/** What a branch's </> button opens its checkout in (Editor.tsx). */
export function CodeEditor() {
  const { prefs } = useAppState();
  const editors = useEditors();
  const editor = chosenEditor(editors);
  return (
    <Setting id="code-editor">
      <div className="setting-text">
        <label className="setting-label" htmlFor="set-editor">
          Code editor
        </label>
        <span className="setting-hint">
          What a branch's {"</>"} button opens its checkout in.{" "}
          {editors.length === 0 && "No editor this app knows was found in Applications."}
        </span>
      </div>
      <select
        id="set-editor"
        className="setting-input"
        value={editor ?? ""}
        disabled={!editors.length}
        onChange={(e) => void savePrefs({ ...prefs, editor: e.target.value })}
      >
        {editors.map((e) => (
          <option key={e} value={e}>
            {e}
          </option>
        ))}
      </select>
    </Setting>
  );
}
