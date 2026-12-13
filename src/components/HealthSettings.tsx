// Settings › Agents › Sessions (S85): the machine's two session-health
// switches, both on unless turned off, kept by the machine itself (src-tauri
// health/store.rs) so the phone and the desktop show the same.
import { setHealthSettings, useHealthSettings } from "../nebula/healthLoad";
import { Group, Setting, Switch } from "./SettingsKit";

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
            Compact idle Claude threads
          </label>
          <span className="setting-hint">
            A Claude thread over 200k tokens that wrote a one-hour prompt cache gets <code>/compact</code> about 54 minutes
            after its last reply, while the cache is still warm, so its next turn doesn't pay to rebuild it. Only at its
            prompt with nothing typed, nothing sent for 5 minutes, not waiting on you, and with Claude Code's own
            auto-compact on. A thread nebula put to sleep is left alone. The Read view marks each one.
          </span>
        </div>
        <Switch id="set-idle-compaction" on={s.idleCompaction} onChange={(v) => void setHealthSettings({ idleCompaction: v })} />
      </Setting>
      <Setting id="auto-continue">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-auto-continue">
            Continue after a usage limit
          </label>
          <span className="setting-hint">
            A thread stopped at a usage limit whose line says when it resets is told "Continue where you left off" a
            minute after, once. Not if you've written to it since or it moved on. Each such thread's card has Don't.
          </span>
        </div>
        <Switch id="set-auto-continue" on={s.autoContinue} onChange={(v) => void setHealthSettings({ autoContinue: v })} />
      </Setting>
    </Group>
  );
}
