// Settings › Agents › Sessions (S85): the machine's two session-health
// switches, both on unless turned off, kept by the machine itself (src-tauri
// health/store.rs) so the phone and the desktop show the same.
import { setHealthSettings, useHealthSettings } from "../nebula/healthLoad";
import { Group, More, Setting, Switch, Where } from "./SettingsKit";

const RUNNER = {
  serve: "This machine's Observatory server does it, with this app closed too.",
  app: "This app does it while it's open; with a server running for this daemon, the server does.",
};

export function SessionHealth() {
  const s = useHealthSettings();
  if (!s) return null;
  return (
    <Group title="Sessions" note={s.runner ? RUNNER[s.runner] : "Nothing is watching right now."}>
      <Setting id="idle-compaction">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-idle-compaction">
            Compact idle Claude threads{" "}
            <Where />
          </label>
          <span className="setting-hint">
            Sends <code>/compact</code> to a long idle thread before its prompt cache runs out, so its next turn costs less.{" "}
            <More>
              For threads over 200k tokens with a one-hour cache, about 54 minutes after the last reply. Only at its
              prompt with nothing typed, nothing sent for 5 minutes, not waiting on you, and with Claude Code's own
              auto-compact on. A thread nebula put to sleep is left alone. The Read view marks each one.
            </More>
          </span>
        </div>
        <Switch id="set-idle-compaction" on={s.idleCompaction} onChange={(v) => void setHealthSettings({ idleCompaction: v })} />
      </Setting>
      <Setting id="auto-continue">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-auto-continue">
            Continue after a usage limit{" "}
            <Where />
          </label>
          <span className="setting-hint">
            A thread stopped at a usage limit is told to continue a minute after it resets.{" "}
            <More>
              Once, and only when its line says when that is. Not if you've written to it since or it moved on. Each such thread's card has Don't.
            </More>
          </span>
        </div>
        <Switch id="set-auto-continue" on={s.autoContinue} onChange={(v) => void setHealthSettings({ autoContinue: v })} />
      </Setting>
    </Group>
  );
}
