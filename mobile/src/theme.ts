// The desktop's themes (src/nebula/palettes.ts): each a set of surfaces,
// text and its own accent, in Dark, Black or Light, picked in Settings ›
// Appearance (ThemeSetting.tsx). Status stays the only loud color, where only
// what needs you is loud, and adapts to the surface. Screens build their
// StyleSheets from C when they load, so the choice is read once, at launch,
// and changing it restarts the app.
import { Appearance, Platform } from "react-native";
import { contrast, lookOf, mixHex, paletteOf, type Shade } from "@shared/nebula/palettes";
import type { AgentStatus } from "@shared/nebula/types";
import type { Level } from "@shared/nebula/planLimits";
import { lookStore } from "@/lib/lookStore";
import { systemStyle } from "@/lib/nativePhone";

export type AppearanceChoice = "system" | Shade;
export const APPEARANCES: { id: AppearanceChoice; label: string }[] = [
  { id: "system", label: "System" },
  { id: "dark", label: "Dark" },
  { id: "black", label: "Black" },
  { id: "light", label: "Light" },
];
export const LOOK_KEY = "observatory.look";
export const APPEARANCE_KEY = "observatory.appearance";

/** A stored appearance as one of the four; anything else is System. */
export function appearanceOf(v: unknown): AppearanceChoice {
  return v === "dark" || v === "black" || v === "light" ? v : "system";
}

/** The shade an appearance comes to, System by what iOS says. */
export function shadeOf(choice: AppearanceChoice, os: string | null | undefined): Shade {
  return choice === "system" ? (os === "light" ? "light" : "dark") : choice;
}

/** The desktop's status colors (styles.css): night's, and a step darker on
 *  light so they hold contrast. */
const STATUS = {
  dark: { waiting: "#f2917b", running: "#a0b6ff", done: "#8fd6b4", idle: "#7f879c", error: "#e0708f", amber: "#f2b84b" },
  light: { waiting: "#b5482c", running: "#4a5fc4", done: "#1d7a57", idle: "#8a8d99", error: "#b8365f", amber: "#96600a" },
};

/** Every color the app draws with, for a theme in a shade. */
export function colorsFor(look: string, shade: Shade) {
  const p = paletteOf(look, shade);
  const light = shade === "light";
  // Raised is the least contrasting surface. Keep passing colors intact
  // and nudge only as far toward the theme's ink as small text needs.
  // A reply's bubble (S105): the desktop's `--bubble`; on light, where that's
  // lost against the page behind it, what's raised, a step darker.
  const raised = shade === "dark" ? mixHex(p.text, p.raised, 0.035) : p.raised;
  let bubble = p.bubble;
  if (light) for (let step = 0; step < 40; step++) {
    bubble = mixHex(p.text, p.raised, step / 100);
    if (contrast(bubble, p.night) >= 1.22) break;
  }
  const readable = (color: string) => {
    for (let step = 0; step < 50; step++) {
      const candidate = mixHex(p.text, color, step / 50);
      if (contrast(candidate, raised) >= 4.5 && contrast(candidate, bubble) >= 4.5) return candidate;
    }
    return p.text;
  };
  const status = { ...(light ? STATUS.light : STATUS.dark) };
  for (const key of Object.keys(status) as (keyof typeof status)[]) status[key] = readable(status[key]);
  // The desktop tells a panel from the page by the window round it. A phone's
  // is all page, so on dark a card is a step lighter, and its edge with it.
  const dark = shade === "dark";
  const panel = dark ? mixHex(p.raised, p.panel, 0.45) : p.panel;
  return {
    night: p.night,
    panel,
    raised,
    line: dark ? mixHex(p.text, p.line, 0.07) : p.line,
    term: p.term,
    text: p.text,
    muted: p.muted,
    faint: readable(p.faint),
    accent: readable(p.accent),
    /** A small thing to tap in a line of its own ("Show 4 more"): ink, so the
     *  accent is left for the one thing to do, and what waits on you. */
    link: mixHex(p.text, p.muted, 0.7),
    /** What's picked of a few side by side: a faint wash of the accent, and
     *  its words in it. */
    picked: mixHex(p.accent, raised, light ? 0.12 : 0.13),
    /** Words on the accent: ink on a dark theme's pale accent, white on a
     *  light one's deep accent. */
    accentInk: light ? "#ffffff" : p.panel,
    ...status,
    bubble,
    /** A row's pressed state: halfway from a panel to what's raised. */
    press: mixHex(raised, panel, 0.5),
    scrim: shade === "black" ? "rgba(0, 0, 0, 0.7)" : light ? "rgba(18, 23, 38, 0.3)" : "rgba(4, 6, 12, 0.6)",
  };
}

/** The theme chosen, as it was at launch. */
export const LOOK = lookOf(lookStore.get(LOOK_KEY)).id;
export const APPEARANCE = appearanceOf(lookStore.get(APPEARANCE_KEY));

/** The app's own windows (keyboards, alerts, the status bar's default) take
 *  the shade picked; System lifts that, so iOS says what it is. */
function launchShade(): Shade {
  // What iOS is set to, where the build can say; then the windows keep the
  // shade the screens were drawn in, until the app starts again (followSystem.ts).
  const os = systemStyle();
  const shade = os ? shadeOf(APPEARANCE, os) : null;
  try {
    Appearance.setColorScheme?.(!shade && APPEARANCE === "system" ? "auto" : (shade ?? APPEARANCE) === "light" ? "light" : "dark");
  } catch {
    // No native Appearance (the tests): the stored choice still counts.
  }
  return shade ?? shadeOf(APPEARANCE, Appearance.getColorScheme?.());
}
export const SHADE: Shade = launchShade();
export const isLight = SHADE === "light";

export const C = colorsFor(LOOK, SHADE);

export const STATUS_COLOR: Record<AgentStatus, string> = {
  needs_feedback: C.waiting,
  running: C.running,
  finished: C.done,
  fresh: C.idle,
  terminated: C.idle,
  disconnected: C.idle,
};

/** A label that says more than its status (standing.ts), in its mark's colour. */
export const STANDING_COLOR = { needs: C.waiting, limit: C.amber } as const;

/** A usage meter's fill, by the desktop's scale (planLimits.ts): green under
 *  80%, yellow from 80, red from 90. */
export const LEVEL_COLOR: Record<Level, string> = { ok: C.done, warn: C.amber, high: C.error };

export const MONO = Platform.select({ ios: "Menlo", default: "ui-monospace, SFMono-Regular, Menlo, monospace" });

export const R = { row: 12, card: 14, sheet: 18, pill: 999 };

/** The least a thing you tap measures, both ways (Apple's 44 points). */
export const TAP = 44;
/** A text link's reach past its one line, so it's TAP tall: a 15–17 pt
 *  line gives 14 above and below; 10 either side. */
export const SLOP = { top: 14, bottom: 14, left: 10, right: 10 };

/** Text sizes, smallest first: the only ones the app uses. */
export const T = {
  /** Badges, counts. */
  tiny: 11,
  /** A terminal's lines quoted, timestamps. */
  caption: 12,
  /** Secondary lines under a row, small links. */
  note: 13,
  /** Muted body text, status lines. */
  small: 14,
  /** Links, field values. */
  label: 15,
  /** What you read and type. */
  body: 17,
  /** Buttons and a screen's own title. */
  title: 17,
  /** A row's › chevron. */
  chevron: 18,
  /** An empty screen's heading. */
  heading: 20,
  /** A tab's own title. */
  large: 32,
};

/** As far as a row's short words (its age, its machine) grow with iOS's text
 *  size, so they leave its name room. */
export const SMALL = 1.3;

/** The words over a group of rows, everywhere there is one. */
export const SECTION = { color: C.muted, fontSize: T.label, fontWeight: "600" } as const;

/** Line heights for the sizes in T that wrap, about 1.35 of each (the
 *  Decisions cards and the reader's reply card use these). */
export const LH = {
  note: 18,
  small: 20,
  label: 21,
  body: 23,
  title: 23,
  heading: 27,
};
