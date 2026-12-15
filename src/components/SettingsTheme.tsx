// Settings › Appearance's look (theme.ts): the theme, its shade, and the
// accent shared with the TUI. Each theme shows as a small window in its own
// colors, in the shade you're in, so you can see it before you pick it.
import { THEMES, type Settings } from "../nebula/settings";
import { ACCENTS, MODES, resolvedMode, savePrefs, themeName } from "../nebula/theme";
import { LOOKS, lookOf, paletteOf, type Look, type Shade } from "../nebula/palettes";
import { useAppState } from "../nebula/store";
import { Setting } from "./SettingsKit";

export function ModeSetting() {
  const { prefs } = useAppState();
  return (
    <Setting id="app-mode" search="dark light mode black">
      <div className="setting-text">
        <span className="setting-label" id="mode-label">
          Appearance
        </span>
        <span className="setting-hint">System follows macOS. Black is pure black, for OLED screens.</span>
      </div>
      <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="mode-label">
        {MODES.map((m) => (
          <button
            key={m.id}
            role="radio"
            aria-checked={(prefs.mode ?? "system") === m.id}
            className={(prefs.mode ?? "system") === m.id ? "is-on" : ""}
            onClick={() => void savePrefs({ ...prefs, mode: m.id })}
          >
            {m.label}
          </button>
        ))}
      </div>
    </Setting>
  );
}

/** A theme as a tiny window: a sidebar, rows, a reply and its accent. */
function LookPreview({ look, shade }: { look: Look; shade: Shade }) {
  const p = paletteOf(look.id, shade);
  return (
    <span className="look-preview" style={{ background: p.night, borderColor: p.line }} aria-hidden>
      <span className="look-side" style={{ background: p.panel, borderColor: p.line }}>
        <span className="look-line" style={{ background: p.text, width: "70%" }} />
        <span className="look-row" style={{ background: p.raised }}>
          <span className="look-dot" style={{ background: p.accent }} />
          <span className="look-line" style={{ background: p.muted, width: "60%" }} />
        </span>
        <span className="look-line" style={{ background: p.faint, width: "50%" }} />
      </span>
      <span className="look-main">
        <span className="look-line" style={{ background: p.text, width: "80%" }} />
        <span className="look-line" style={{ background: p.muted, width: "65%" }} />
        <span className="look-bubble" style={{ background: p.bubble }} />
        <span className="look-button" style={{ background: p.accent }} />
      </span>
    </span>
  );
}

export function ThemeSetting() {
  const { prefs } = useAppState();
  const current = lookOf(prefs.look).id;
  const shade = resolvedMode(prefs.mode);
  return (
    <Setting id="app-theme" search="theme colors palette look" stack>
      <div className="setting-text">
        <span className="setting-label" id="look-label">
          Theme
        </span>
        <span className="setting-hint">The window’s colors, in the appearance above. The iPhone app has the same themes, in its own Settings.</span>
      </div>
      <div className="looks" role="radiogroup" aria-labelledby="look-label">
        {LOOKS.map((look) => (
          <button
            key={look.id}
            role="radio"
            aria-checked={current === look.id}
            className={`look${current === look.id ? " is-on" : ""}`}
            onClick={() => void savePrefs({ ...prefs, look: look.id })}
          >
            <LookPreview look={look} shade={shade} />
            <span className="look-name">{look.label}</span>
            <span className="look-note">{look.note}</span>
          </button>
        ))}
      </div>
    </Setting>
  );
}

export function ColorTheme({ settings, save }: { settings: Settings; save: (k: string, v: unknown) => void }) {
  const { prefs } = useAppState();
  const theme = themeName(settings.theme);
  const mode = resolvedMode(prefs.mode);
  const shade = mode === "light" ? "light" : "dark";
  return (
    <Setting id="color-theme" stack>
      <div className="setting-text">
        <span className="setting-label" id="accent-label">
          Accent
        </span>
        <span className="setting-hint">Default is the theme’s own. The others are shared with the TUI’s theme.</span>
      </div>
      <div className="swatches" role="radiogroup" aria-labelledby="accent-label">
        {THEMES.map((t) => (
          <button
            key={t}
            role="radio"
            aria-checked={theme === t}
            className={`swatch${theme === t ? " is-on" : ""}`}
            onClick={() => save("theme", t)}
          >
            <span
              className="swatch-dot"
              style={{ background: t === "default" ? paletteOf(lookOf(prefs.look).id, mode).accent : ACCENTS[t][shade] }}
              aria-hidden
            />
            {t}
          </button>
        ))}
      </div>
    </Setting>
  );
}
