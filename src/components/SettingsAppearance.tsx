// Settings › Appearance: the app's theme and layout, and the terminal's type.
// Moved out of Settings.tsx to keep it under the size ratchet.
import type { Settings } from "../nebula/settings";
import { useAppState } from "../nebula/store";
import { LINE_HEIGHTS, SIZE_MAX, SIZE_MIN, TERM_FONTS, termFont } from "../nebula/termfont";
import { savePrefs } from "../nebula/theme";
import { APP_SIZES, appSizeId } from "../nebula/appSize";
import { IS_WEB } from "../web/platform";
import { Group, More, Setting, Switch } from "./SettingsKit";
import { SidebarLayoutSetting } from "./SettingsMore";
import { ColorTheme, ModeSetting, ThemeSetting } from "./SettingsTheme";

/** What the picked face is shown setting: a Claude Code turn in miniature. */
const FONT_SAMPLE = `> why are synonyms ignored?

● Read(src/search/analyzer.ts)
  ⎿  Read 168 lines
● Rebuild drops the filter:
  if (opts.rebuild) f = [];`;

/** The terminal's type: each face says its own name and the characters that
 *  tell faces apart, and the one picked sets a few lines as the terminal would. */
function TerminalType() {
  const { prefs } = useAppState();
  const font = termFont(prefs);
  const face = TERM_FONTS.find((f) => f.family === font.family) ?? TERM_FONTS[0];
  return (
    <Group title="Terminal text">
      <Setting id="terminal-size">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-term-size">
            Size
          </label>
          <span className="setting-hint">On top of the app's size. ⌘+ and ⌘− change it from anywhere; ⌘0 puts it back.</span>
        </div>
        <div className="stepper">
          <button
            className="btn btn-sm"
            aria-label="Smaller"
            disabled={font.size <= SIZE_MIN}
            onClick={() => void savePrefs({ ...prefs, terminalFontSize: font.size - 1 })}
          >
            −
          </button>
          <output id="set-term-size" className="stepper-value" aria-live="polite">
            {font.size} pt
          </output>
          <button
            className="btn btn-sm"
            aria-label="Larger"
            disabled={font.size >= SIZE_MAX}
            onClick={() => void savePrefs({ ...prefs, terminalFontSize: font.size + 1 })}
          >
            +
          </button>
        </div>
      </Setting>
      <Setting id="terminal-line-spacing">
        <div className="setting-text">
          <span className="setting-label" id="term-line-label">
            Line spacing
          </span>
          <span className="setting-hint">Tight fits more lines on screen; Relaxed is easier to read.</span>
        </div>
        <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="term-line-label">
          {LINE_HEIGHTS.map((l) => (
            <button
              key={l.value}
              role="radio"
              aria-checked={font.lineHeight === l.value}
              className={font.lineHeight === l.value ? "is-on" : ""}
              onClick={() => void savePrefs({ ...prefs, terminalLineHeight: l.value })}
            >
              {l.label}
            </button>
          ))}
        </div>
      </Setting>
      <Setting id="terminal-font" stack>
        <div className="setting-text">
          <span className="setting-label" id="term-font-label">
            Font
          </span>
          <span className="setting-hint">Shown below in your size and spacing. Picking one changes the terminal now.</span>
        </div>
        <div className="font-picks" role="radiogroup" aria-labelledby="term-font-label">
          {TERM_FONTS.map((f) => (
            <button
              key={f.id}
              role="radio"
              aria-checked={face.id === f.id}
              className={`font-pick${face.id === f.id ? " is-on" : ""}`}
              title={f.note}
              onClick={() => void savePrefs({ ...prefs, terminalFont: f.id })}
            >
              <span className="font-pick-name" style={{ fontFamily: f.family }}>
                {f.label}
              </span>
              <span className="font-pick-tell" style={{ fontFamily: f.family }} aria-hidden>
                {"0O 1lI {} => !=="}
              </span>
            </button>
          ))}
        </div>
        <pre className="font-sample" style={{ fontFamily: face.family, fontSize: font.size, lineHeight: font.lineHeight }} aria-hidden>
          {FONT_SAMPLE}
        </pre>
      </Setting>
    </Group>
  );
}

/** How big the whole app is; a browser has its own zoom for that. */
function AppSizeSetting() {
  const { prefs } = useAppState();
  const current = appSizeId(prefs);
  return (
    <Setting id="app-size">
      <div className="setting-text">
        <span className="setting-label" id="app-size-label">
          App size
        </span>
        <span className="setting-hint">How big everything is: text, icons and spacing.</span>
      </div>
      <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="app-size-label">
        {APP_SIZES.map((s) => (
          <button
            key={s.label}
            role="radio"
            aria-checked={current === (s.id ?? "medium")}
            className={current === (s.id ?? "medium") ? "is-on" : ""}
            onClick={() => void savePrefs({ ...prefs, appSize: s.id })}
          >
            {s.label}
          </button>
        ))}
      </div>
    </Setting>
  );
}

export function Appearance({ settings, save }: { settings: Settings; save: (k: string, v: unknown) => void }) {
  const { prefs } = useAppState();
  return (
    <>
      <Group title="Desktop app">
        <ModeSetting />
        <ThemeSetting />
        {!IS_WEB && <AppSizeSetting />}
        <ColorTheme settings={settings} save={save} />
        <Setting id="sidebar-cat">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-pet">
              Pet
            </label>
            <span className="setting-hint">
              Your pet in the window&apos;s corner: say what you want and it starts the thread.{" "}
              <More>Drag it to the other side. In the Read view, a cat and its workers show who’s working above the reply box.</More>
            </span>
          </div>
          <Switch id="set-pet" on={prefs.pet !== false} onChange={(on) => void savePrefs({ ...prefs, pet: on })} />
        </Setting>
        <Setting id="status-bar">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-status-bar">
              Status bar
            </label>
            <span className="setting-hint">
              A line along the bottom of the window. Right-click it to pick what it shows.{" "}
              <More>Usage, threads, the branch, dev servers, keep awake and the daemon.</More>
            </span>
          </div>
          <Switch id="set-status-bar" on={prefs.statusBar !== false} onChange={(on) => void savePrefs({ ...prefs, statusBar: on })} />
        </Setting>
        <SidebarLayoutSetting />
      </Group>
      <TerminalType />
    </>
  );
}
