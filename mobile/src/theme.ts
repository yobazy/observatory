// Night watch, the desktop's dark palette (src/styles.css): night blue
// stepping lighter toward what you touch, ivory text, and status as the only
// loud color, where only what needs you is loud.
import { Platform } from "react-native";
import type { AgentStatus } from "@shared/nebula/types";
import type { Level } from "@shared/nebula/planLimits";

export const C = {
  night: "#0f1320",
  panel: "#121726",
  raised: "#1e2538",
  line: "#1f2638",
  term: "#0d1120",
  text: "#efeadf",
  muted: "#b7b3a8",
  faint: "#8f8c86",
  accent: "#f0a28b",
  accentInk: "#121726",
  waiting: "#f2917b",
  running: "#a0b6ff",
  done: "#8fd6b4",
  idle: "#7f879c",
  error: "#e0708f",
  amber: "#f2b84b",
  /** A reply's bubble in a chat (S105): the desktop's night `--bubble`. */
  bubble: "#22262f",
  /** A row's pressed state. */
  press: "#182035",
  scrim: "rgba(4, 6, 12, 0.6)",
};

export const STATUS_COLOR: Record<AgentStatus, string> = {
  needs_feedback: C.waiting,
  running: C.running,
  finished: C.done,
  fresh: C.idle,
  terminated: C.idle,
  disconnected: C.idle,
};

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

/** Text sizes, smallest first. Use these in new and touched code; most of
 *  the app still says its sizes inline. */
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
  body: 16,
  /** Buttons and a screen's own title. */
  title: 17,
  /** A row's › chevron. */
  chevron: 18,
  /** An empty screen's heading. */
  heading: 20,
};

/** Line heights for the sizes in T that wrap, about 1.35 of each (the
 *  Decisions cards and the reader's reply card use these). */
export const LH = {
  note: 18,
  small: 20,
  label: 21,
  body: 22,
  title: 23,
  heading: 27,
};
