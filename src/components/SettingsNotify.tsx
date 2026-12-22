// Settings › Notifications: the chimes (delight.ts), quiet hours on the
// phone's day strip (S135), and what this machine pushes to the phone (S98). Quiet hours hold the app's chimes
// and banners and the phone's pushes alike, 22:00 to 08:00 unless changed;
// the phone's Settings › Notifications sets the rest (what pushes at once,
// the check-ins, the morning brief), shown here as it reads. The keys and
// their defaults are pushPrefs.ts's, which the serve reads too.
import { savePrefs } from "../nebula/theme";
import { useAppState } from "../nebula/store";
import { play } from "../nebula/delight";
import { briefWords, checkInWords, DAY_NAMES, DAY_SHORT, daysKept, hhmm, nowWords, patchOf, readPushPrefs, type PrefPatch } from "../nebula/pushPrefs";
import { clock24 } from "../nebula/quietStrip";
import type { DesktopPrefs } from "../nebula/theme";
import { Group, More, Setting, Switch } from "./SettingsKit";
import { QuietStrip } from "./QuietStrip";

/** Whether this Mac writes times on a 24-hour clock. */
export const H24 = clock24();

/** `prefs` with a pushPrefs change laid over it. */
function withPatch(prefs: DesktopPrefs, { prefs: set, removed }: PrefPatch): DesktopPrefs {
  const next: DesktopPrefs = { ...prefs, ...set };
  for (const k of removed) delete next[k];
  return next;
}

/** The desktop app's chimes (delight.ts). */
export function Sounds() {
  const { prefs } = useAppState();
  return (
    <Group title="Sounds">
      <Setting id="sounds">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-sounds">
            Sounds
          </label>
          <span className="setting-hint">
            A soft chime when a turn ends or a task starts waiting on you. <More>Never for the thread you&apos;re looking at.</More>
          </span>
        </div>
        <div className="setting-inline">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={prefs.soundVolume ?? 0.5}
            disabled={prefs.sounds === false}
            onChange={(e) => void savePrefs({ ...prefs, soundVolume: Number(e.target.value) })}
            onMouseUp={() => play("done", true)}
            onKeyUp={() => play("done", true)}
            aria-label="Volume"
            className="volume"
          />
          <Switch id="set-sounds" on={prefs.sounds !== false} onChange={(on) => void savePrefs({ ...prefs, sounds: on })} />
        </div>
      </Setting>
      <Setting id="sand-sound">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-sand-sound">
            Sand when a thread finishes
          </label>
          <span className="setting-hint">
            A soft hiss of settling sand instead of the chime, only while the app is in the background.{" "}
            <button className="link-btn" onClick={() => play("sand", true)} disabled={prefs.sounds === false}>
              Play it
            </button>
          </span>
        </div>
        <Switch
          id="set-sand-sound"
          on={prefs.sandSound === true}
          onChange={(on) => void savePrefs({ ...prefs, sandSound: on })}
        />
      </Setting>
    </Group>
  );
}

/** Quiet hours: on, the day strip with from and to as its handles (and
 *  typed under it), and the nights they start on. */
export function QuietHours() {
  const { prefs } = useAppState();
  const p = readPushPrefs(prefs);
  const save = (patch: PrefPatch) => void savePrefs(withPatch(prefs, patch));
  const toggleDay = (d: number) => save(patchOf("quietDays", daysKept(p.quietDays.map((on, i) => (i === d ? !on : on)))));
  return (
    <Group title="Quiet hours">
      <Setting id="quiet-hours">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-quiet">
            Quiet hours
          </label>
          <span className="setting-hint">
            No chimes, banners or pushes to the phone between these times.{" "}
            <More>
              What's waiting on you is pushed when they end; the badge and the menu bar still count. Drag the night's edges, or type the times.
            </More>
          </span>
        </div>
        <Switch id="set-quiet" on={p.quietOn} onChange={(on) => save(patchOf("quietHours", on))} />
        <QuietStrip p={p} disabled={!p.quietOn} h24={H24} onSave={(key, clock) => save(patchOf(key, hhmm(clock)))}>
          <div className="setting-inline quiet-times" role="group" aria-label="Quiet hours, typed">
            <input
              type="time"
              className="setting-input time-input"
              value={p.quietFrom}
              disabled={!p.quietOn}
              onChange={(e) => save(patchOf("quietFrom", e.target.value || undefined))}
              aria-label="From"
            />
            <span className="git-muted">to</span>
            <input
              type="time"
              className="setting-input time-input"
              value={p.quietTo}
              disabled={!p.quietOn}
              onChange={(e) => save(patchOf("quietTo", e.target.value || undefined))}
              aria-label="To"
            />
          </div>
        </QuietStrip>
      </Setting>
      <Setting id="quiet-days">
        <div className="setting-text">
          <span className="setting-label" id="quiet-days-label">
            On these nights
          </span>
          <span className="setting-hint">
            Pick the day each quiet stretch starts. <More>Friday&apos;s runs into Saturday morning.</More>
          </span>
        </div>
        <div className="chips" role="group" aria-labelledby="quiet-days-label">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <button
              key={d}
              type="button"
              className={`chip${p.quietDays[d] ? " is-on" : ""}`}
              aria-pressed={p.quietDays[d]}
              aria-label={DAY_NAMES[d]}
              disabled={!p.quietOn}
              onClick={() => toggleDay(d)}
            >
              {DAY_SHORT[d]}
            </button>
          ))}
        </div>
      </Setting>
    </Group>
  );
}

/** What this machine pushes to the phone, as the phone set it. */
export function PhonePushes() {
  const { prefs } = useAppState();
  const p = readPushPrefs(prefs);
  return (
    <Group title="Pushes to the phone" note="set on the phone, in Settings › Notifications">
      <Setting id="phone-pushes">
        <div className="setting-text">
          <span className="setting-label">Pushed at once</span>
          <span className="setting-hint">
            Sent outside quiet hours. <More>Each push says the project and thread, then the answer or the question.</More>
          </span>
        </div>
        <span className="git-muted">{nowWords(p)}</span>
      </Setting>
      <Setting id="phone-check-ins">
        <div className="setting-text">
          <span className="setting-label">Check-ins</span>
          <span className="setting-hint">One push listing what finished since the last, from the machine the assistant lives on.</span>
        </div>
        <span className="git-muted">{p.pushFinished ? "Off: finished threads push at once" : checkInWords(p.checkIns)}</span>
      </Setting>
      <Setting id="phone-brief">
        <div className="setting-text">
          <span className="setting-label">Morning brief</span>
          <span className="setting-hint">What finished overnight, what waits on you, and the Matrix's top idea.</span>
        </div>
        <span className="git-muted">{briefWords(p)}</span>
      </Setting>
    </Group>
  );
}
