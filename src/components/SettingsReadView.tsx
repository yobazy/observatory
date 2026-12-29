// Settings › Reading & previews › Read view: how a thread reads in the Read
// view (Reader.tsx). Moved out of Settings.tsx to keep it under the size ratchet.
import { Group, More, Setting, Switch } from "./SettingsKit";
import { getState, useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { pickFolder } from "../nebula/client";
import { ReadSample } from "./SettingsReadSample";
import { ReadDetailSetting } from "./SettingsReadDetail";

const READER_TEXT = [
  { id: "small", label: "Small" },
  { id: undefined, label: "Medium" },
  { id: "large", label: "Large" },
] as const;

const READER_WIDTH = [
  { id: undefined, label: "Reading width" },
  { id: "wide", label: "Full width" },
] as const;

/** How the Read view (Reader.tsx) sets a thread: its text size, width,
 *  whether it reads as a chat, and how much of the work it shows. */
export function ReadView() {
  const { prefs } = useAppState();
  return (
    <Group title="Read view">
      <Setting id="reader-text-size">
        <div className="setting-text">
          <span className="setting-label" id="reader-text-label">
            Text size
          </span>
          <span className="setting-hint">How large replies read when a thread is shown as Read, on top of the app's size.</span>
        </div>
        <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="reader-text-label">
          {READER_TEXT.map((o) => (
            <button
              key={o.label}
              role="radio"
              aria-checked={prefs.readerText === o.id}
              className={prefs.readerText === o.id ? "is-on" : ""}
              onClick={() => void savePrefs({ ...prefs, readerText: o.id })}
            >
              {o.label}
            </button>
          ))}
        </div>
        <ReadSample />
      </Setting>
      <Setting id="reader-width">
        <div className="setting-text">
          <span className="setting-label" id="reader-width-label">
            Width
          </span>
          <span className="setting-hint">A column kept to a comfortable line length, or the whole pane.</span>
        </div>
        <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="reader-width-label">
          {READER_WIDTH.map((o) => (
            <button
              key={o.label}
              role="radio"
              aria-checked={prefs.readerWidth === o.id}
              className={prefs.readerWidth === o.id ? "is-on" : ""}
              onClick={() => void savePrefs({ ...prefs, readerWidth: o.id })}
            >
              {o.label}
            </button>
          ))}
        </div>
      </Setting>
      <Setting id="chat-bubbles">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-chat-bubbles">
            Chat bubbles
          </label>
          <span className="setting-hint">
            Your messages in the project&apos;s colour and replies in soft bubbles. <More>The time shows only where time has passed.</More>
          </span>
        </div>
        <Switch
          id="set-chat-bubbles"
          on={prefs.chatBubbles !== false}
          onChange={(on) => void savePrefs({ ...prefs, chatBubbles: on ? undefined : false })}
        />
      </Setting>
      <ReadDetailSetting />
      <Setting id="preselect-recommended">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-preselect-recommended">
            Preselect the recommended option
          </label>
          <span className="setting-hint">
            A decision starts with the reply&apos;s own pick picked, so Confirm sends it at once. <More>Off, Confirm waits for you to pick.</More>
          </span>
        </div>
        <Switch
          id="set-preselect-recommended"
          on={prefs.preselectRecommended === true}
          onChange={(on) => void savePrefs({ ...prefs, preselectRecommended: on || undefined })}
        />
      </Setting>
      <Setting id="waiting-panel">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-waiting-panel">
            Answer other threads from here
          </label>
          <span className="setting-hint">
            While you&apos;re in a thread, a prompt another one stops at shows in the corner, to answer without leaving. <More>Off, it waits in the Inbox.</More>
          </span>
        </div>
        <Switch id="set-waiting-panel" on={prefs.waitingPanel !== false} onChange={(on) => void savePrefs({ ...prefs, waitingPanel: on ? undefined : false })} />
      </Setting>
      <Setting id="notes-folder">
        <div className="setting-text">
          <span className="setting-label">Notes folder</span>
          <span className="setting-hint">
            {prefs.notesFolder ? (
              <>
                Save as note writes a reply to <code>{prefs.notesFolder}</code>.
              </>
            ) : (
              "Where Save as note on a reply writes it, as Markdown: an Obsidian vault, or any folder."
            )}
          </span>
        </div>
        <div className="setting-inline">
          {prefs.notesFolder && (
            <button className="btn" onClick={() => void savePrefs({ ...prefs, notesFolder: undefined })}>
              Clear
            </button>
          )}
          <button
            className="btn"
            onClick={() =>
              void pickFolder(prefs.notesFolder, "Choose where notes go").then((dir) => {
                if (dir) void savePrefs({ ...getState().prefs, notesFolder: dir });
              })
            }
          >
            {prefs.notesFolder ? "Change…" : "Choose…"}
          </button>
        </div>
      </Setting>
    </Group>
  );
}
