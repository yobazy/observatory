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
