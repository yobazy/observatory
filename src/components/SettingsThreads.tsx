// Settings › Sessions: what happens to finished threads, and what a thread's
// row shows. Moved out of Settings.tsx to keep it under the size ratchet.
import { Group, More, Setting, Switch } from "./SettingsKit";
import { useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";

/** Finished threads that said they're safe to close (autocloseRunner.ts),
 *  and what a thread's row in the sidebar shows under it (RowMade.tsx). */
export function ThreadsSettings() {
  const { prefs } = useAppState();
  return (
    <Group title="Threads">
      <Setting id="auto-close">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-auto-close">
            Close safe threads after a day
          </label>
          <span className="setting-hint">
            A thread whose last reply ends ✅ Safe to close is archived a day after it finished.{" "}
            <More>
              Not if something was sent to it since. Pinned threads, ones flagged to follow up, and the one you have open stay.
            </More>
          </span>
        </div>
        <Switch
          id="set-auto-close"
          on={prefs.autoCloseSafe !== false}
          onChange={(on) => void savePrefs({ ...prefs, autoCloseSafe: on ? undefined : false })}
        />
      </Setting>
      <Setting id="made-under-rows">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-made-under-rows">
            Show what threads made under them
          </label>
          <span className="setting-hint">
            The newest pictures a thread made, small under its row in the sidebar. Click one to open it.
          </span>
        </div>
        <Switch
          id="set-made-under-rows"
          on={prefs.madeUnderRows !== false}
          onChange={(on) => void savePrefs({ ...prefs, madeUnderRows: on ? undefined : false })}
        />
      </Setting>
    </Group>
  );
}
