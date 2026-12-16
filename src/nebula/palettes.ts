// The app's themes: whole looks, each a set of surfaces, text and its own
// accent, by day (light) and by night (dark), with black made from the dark
// one for OLED screens. The desktop app (theme.ts) and the iPhone app
// (mobile/src/theme.ts) both draw from here, so a theme looks the same on
// either. Status colors aren't here: they keep their meaning in every theme,
// so they follow only the shade (styles.css, mobile's C).

export type Shade = "dark" | "black" | "light";

/** One theme's colors for one shade. */
export interface Palette {
  /** The window. */
  night: string;
  /** Sidebars, cards: a step toward you. */
  panel: string;
  /** What's raised off a panel: menus, a hovered control. */
  raised: string;
  line: string;
  /** The terminal's ground. */
  term: string;
  /** A reply's bubble in the chat. */
  bubble: string;
  text: string;
  muted: string;
  faint: string;
  /** The theme's own accent, when the accent setting is left on its default. */
  accent: string;
}

export interface Look {
  id: string;
  label: string;
  /** A few words on its mood, for the picker. */
  note: string;
  dark: Palette;
  light: Palette;
}

export const LOOKS: Look[] = [
  {
    id: "night",
    label: "Night watch",
    note: "Night blue and ivory",
    dark: {
      night: "#0f1320",
      panel: "#121726",
      raised: "#1e2538",
      line: "#1f2638",
      term: "#0d1120",
      bubble: "#22262f",
      text: "#efeadf",
      muted: "#b7b3a8",
      faint: "#8f8c86",
      accent: "#f0a28b",
    },
    light: {
      night: "#eceae4",
      panel: "#f6f5f1",
      raised: "#e2e0d8",
      line: "#dddad1",
      term: "#fbfaf7",
      bubble: "#efede6",
      text: "#121726",
      muted: "#4f5466",
      faint: "#636878",
      accent: "#b5482c",
    },
  },
  {
    id: "graphite",
    label: "Graphite",
    note: "Plain greys, no tint",
    dark: {
      night: "#161618",
      panel: "#1b1b1e",
      raised: "#2a2a2f",
      line: "#29292d",
      term: "#121214",
      bubble: "#26262a",
      text: "#ececee",
      muted: "#b2b2b8",
      faint: "#8c8c93",
      accent: "#8fb2ff",
    },
    light: {
      night: "#ececee",
      panel: "#f7f7f8",
      raised: "#e1e1e5",
      line: "#dbdbe0",
      term: "#ffffff",
      bubble: "#efeff2",
      text: "#1b1b1f",
      muted: "#53535b",
      faint: "#6b6b73",
      accent: "#2f61d4",
    },
  },
  {
    id: "dusk",
    label: "Dusk",
    note: "Plum and rose",
    dark: {
      night: "#17121e",
      panel: "#1c1624",
      raised: "#2b2237",
      line: "#2a2234",
      term: "#130f1a",
      bubble: "#29242f",
      text: "#f2e9ef",
      muted: "#bfb1bd",
      faint: "#968895",
      accent: "#f0a0b8",
    },
    light: {
      night: "#efe8ee",
      panel: "#f9f4f8",
      raised: "#e5dbe4",
      line: "#dfd4de",
      term: "#fdf9fc",
      bubble: "#f2eaf1",
      text: "#24162c",
      muted: "#5b4a62",
      faint: "#726479",
      accent: "#a73c6a",
    },
  },
  {
    id: "moss",
    label: "Moss",
    note: "Deep green and sage",
    dark: {
      night: "#0f1612",
      panel: "#131b16",
      raised: "#1f2b23",
      line: "#1f2a22",
      term: "#0c120e",
      bubble: "#222823",
      text: "#e9eee4",
      muted: "#b2baab",
      faint: "#8a9385",
      accent: "#a5d49b",
    },
    light: {
      night: "#e7ebe2",
      panel: "#f3f6ef",
      raised: "#dce2d5",
      line: "#d6dcce",
      term: "#fafbf7",
      bubble: "#ecf0e7",
      text: "#132017",
      muted: "#4a594e",
      faint: "#617066",
      accent: "#2e7741",
    },
  },
  {
    id: "ember",
    label: "Ember",
    note: "Warm charcoal and amber",
    dark: {
      night: "#17130f",
      panel: "#1c1713",
      raised: "#2c251e",
      line: "#2b241d",
      term: "#13100c",
      bubble: "#2a2621",
      text: "#f4ebdd",
      muted: "#c2b5a3",
      faint: "#998c7b",
      accent: "#f2a65a",
    },
    light: {
      night: "#efe7da",
      panel: "#f9f4eb",
      raised: "#e5dbcb",
      line: "#dfd4c2",
      term: "#fdfaf4",
      bubble: "#f2eadd",
      text: "#251a0f",
      muted: "#5e4e3c",
      faint: "#776755",
      accent: "#a65611",
    },
  },
  {
    id: "tide",
    label: "Tide",
    note: "Deep teal and sea glass",
    dark: {
      night: "#0b1618",
      panel: "#0f1b1e",
      raised: "#1a2c30",
      line: "#1a2a2e",
      term: "#091315",
      bubble: "#1e2a2c",
      text: "#e5efee",
      muted: "#a8bebc",
      faint: "#829896",
      accent: "#6fd2c6",
    },
    light: {
      night: "#e3eeed",
      panel: "#f1f8f7",
      raised: "#d5e3e1",
      line: "#cfdedc",
      term: "#fafdfc",
      bubble: "#e8f2f1",
      text: "#0e2224",
      muted: "#435b5d",
      faint: "#5b7375",
      accent: "#11746c",
    },
  },
];

export const DEFAULT_LOOK = "night";

/** A stored theme id as a look: anything unknown is the default. */
export function lookOf(id: unknown): Look {
  return LOOKS.find((l) => l.id === id) ?? LOOKS[0];
}

const rgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 0, 0];
};

/** `a` mixed into `b`, `t` (0 to 1) of the way to `a`, as #rrggbb. */
export function mixHex(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return `#${x.map((c, i) => Math.round(c * t + y[i] * (1 - t)).toString(16).padStart(2, "0")).join("")}`;
}

/** WCAG contrast between two colors, 1 to 21. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = rgb(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** A look's colors in `shade`. Black is its dark palette pressed toward
 *  pure black: the window and terminal black, panels nearly so, and what's
 *  raised keeping enough of its hue to show. */
export function paletteOf(look: string, shade: Shade): Palette {
  const l = lookOf(look);
  if (shade === "light") return l.light;
  if (shade === "dark") return l.dark;
  const d = l.dark;
  const toward = (c: string, keep: number) => mixHex(c, "#000000", keep);
  return { ...d, night: "#000000", term: "#000000", panel: toward(d.panel, 0.4), raised: toward(d.raised, 0.8), line: toward(d.line, 0.85), bubble: toward(d.bubble, 0.8) };
}
