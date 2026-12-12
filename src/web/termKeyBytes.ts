// The keys a phone's keyboard doesn't have, as the bytes a terminal sends for
// them (S49): the row over the terminal on the phone (TermKeys.tsx) sends
// these, as Orca's accessory row does. No app imports, so the tests read it.

export type TermKeyId = "esc" | "tab" | "backtab" | "up" | "down" | "left" | "right" | "ctrlC" | "ctrlD" | "enter";

export type TermKey = { id: TermKeyId; label: string; name: string };

/** The row, in order. Ctrl and the text size sit beside it. */
export const TERM_KEYS: TermKey[] = [
  { id: "esc", label: "Esc", name: "Escape" },
  { id: "tab", label: "Tab", name: "Tab" },
  { id: "backtab", label: "⇧Tab", name: "Shift-Tab" },
  { id: "up", label: "↑", name: "Up arrow" },
  { id: "down", label: "↓", name: "Down arrow" },
  { id: "left", label: "←", name: "Left arrow" },
  { id: "right", label: "→", name: "Right arrow" },
  { id: "ctrlC", label: "^C", name: "Control-C, stop" },
  { id: "ctrlD", label: "^D", name: "Control-D, end of input" },
  { id: "enter", label: "⏎", name: "Return" },
];

const ARROWS: Partial<Record<TermKeyId, string>> = { up: "A", down: "B", right: "C", left: "D" };

const BYTES: Record<TermKeyId, string> = {
  esc: "\x1b",
  tab: "\t",
  backtab: "\x1b[Z",
  up: "\x1b[A",
  down: "\x1b[B",
  left: "\x1b[D",
  right: "\x1b[C",
  ctrlC: "\x03",
  ctrlD: "\x04",
  enter: "\r",
};

/** What key `id` sends. `appCursor`: the program asked for application
 *  cursor keys (vim, less), whose arrows are `ESC O A`, not `ESC [ A`. */
export function keyBytes(id: TermKeyId, appCursor = false): string {
  const arrow = ARROWS[id];
  return appCursor && arrow ? `\x1bO${arrow}` : BYTES[id];
}

/** The control code Ctrl and `ch` make, as a terminal's keyboard sends it,
 *  or null when Ctrl does nothing to it. */
export function controlCode(ch: string): string | null {
  if (/^[a-z]$/i.test(ch)) return String.fromCharCode(ch.toUpperCase().charCodeAt(0) & 0x1f);
  const other: Record<string, string> = { " ": "\x00", "@": "\x00", "[": "\x1b", "\\": "\x1c", "]": "\x1d", "^": "\x1e", _: "\x1f", "?": "\x7f" };
  return other[ch] ?? null;
}

/** What goes to the terminal when `data` is typed with Ctrl `armed`: its
 *  first character as a control code, and Ctrl lets go either way (a sticky
 *  modifier lasts one key, as on iOS's Shift). */
export function typedWithCtrl(armed: boolean, data: string): { data: string; armed: boolean } {
  if (!armed || !data) return { data, armed };
  const code = controlCode(data[0]);
  return { data: code === null ? data : code + data.slice(1), armed: false };
}

/** The terminal's text size on this device, as a percent of the app's. */
export const SCALE_MIN = 70;
export const SCALE_MAX = 160;
export const SCALE_STEP = 10;
export const SCALE_DEFAULT = 100;

/** A size read back from storage: a whole percent within the range, else
 *  the default. */
export function readScale(saved: string | null): number {
  const n = Number(saved);
  if (saved === null || saved.trim() === "" || !Number.isFinite(n)) return SCALE_DEFAULT;
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(n)));
}

/** One step smaller (-1) or bigger (1), within the range. */
export function stepScale(scale: number, dir: 1 | -1): number {
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, readScale(String(scale)) + dir * SCALE_STEP));
}

/** The terminal's font size at `scale`, to the half point. */
export const scaledSize = (size: number, scale: number) => Math.round((size * scale) / 50) / 2;
