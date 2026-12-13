// The keys a phone's keyboard doesn't have, in a row under the terminal
// (S49): Esc, Tab, ⇧Tab, the arrows, ^C, ^D, a sticky Ctrl and Return, and
// the text size. Only on the phone, while the terminal shows. The row sits
// at the bottom of the thread, so above the keyboard when it's up (the app
// ends where the keyboard begins, phone.css). A tap never takes the focus
// from the terminal, so the keyboard stays up.
import { useSyncExternalStore, type ReactNode } from "react";
import { TERM_KEYS, readScale, stepScale, typedWithCtrl, SCALE_MAX, SCALE_MIN, type TermKeyId } from "./termKeyBytes";
import "./termKeys.css";

const listeners = new Set<() => void>();
const watch = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const notify = () => listeners.forEach((l) => l());

let armed = false;
function setArmed(on: boolean) {
  if (armed === on) return;
  armed = on;
  notify();
}

/** What the terminal sends for `data` typed on the keyboard: with Ctrl
 *  armed, its first letter as a control code, and Ctrl lets go. */
export function ctrlTyped(data: string): string {
  const next = typedWithCtrl(armed, data);
  setArmed(next.armed);
  return next.data;
}

const SCALE_KEY = "observatory.termScale";
let scale: number | null = null;

function readSaved(): number {
  try {
    return readScale(localStorage.getItem(SCALE_KEY));
  } catch {
    return readScale(null);
  }
}

function setScale(next: number) {
  scale = next;
  try {
    localStorage.setItem(SCALE_KEY, String(next));
  } catch {
    // Kept for this visit, then.
  }
  notify();
}

/** The terminal's text size on this device, in percent. */
export function useTermScale(): number {
  return useSyncExternalStore(watch, () => (scale ??= readSaved()));
}

/** The arrows, drawn rather than typed: the fonts' arrows differ in size. */
const TURN: Partial<Record<TermKeyId, number>> = { up: 0, right: 90, down: 180, left: 270 };

function label(id: TermKeyId, text: string): ReactNode {
  if (TURN[id] === undefined) return text;
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden style={{ rotate: `${TURN[id]}deg` }}>
      <path d="M9 15V3M4 8l5-5 5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Keep the focus (and the keyboard) where it is. */
const hold = (e: { preventDefault: () => void }) => e.preventDefault();

export function TermKeys({ onKey, children }: { onKey: (id: TermKeyId) => void; children?: ReactNode }) {
  const ctrl = useSyncExternalStore(watch, () => armed);
  const size = useTermScale();
  const key = (label: ReactNode, name: string, act: () => void, extra?: { className?: string; pressed?: boolean; disabled?: boolean }) => (
    <button
      key={name}
      type="button"
      className={`tk-key${extra?.className ? ` ${extra.className}` : ""}`}
      aria-label={name}
      title={name}
      aria-pressed={extra?.pressed}
      disabled={extra?.disabled}
      onPointerDown={hold}
      onMouseDown={hold}
      onClick={act}
    >
      {label}
    </button>
  );
  return (
    <div className="tk-row" role="toolbar" aria-label="Terminal keys">
      <div className="tk-keys">
        {TERM_KEYS.filter((k) => k.id !== "enter").map((k) => key(label(k.id, k.label), k.name, () => onKey(k.id)))}
        {key("Ctrl", "Control: the next letter you type goes with it", () => setArmed(!armed), {
          className: "tk-ctrl",
          pressed: ctrl,
        })}
        {key("⏎", "Return", () => onKey("enter"))}
        <span className="tk-gap" aria-hidden />
        {key(<>A<small>−</small></>, `Smaller text (${size}%)`, () => setScale(stepScale(size, -1)), { className: "tk-size", disabled: size <= SCALE_MIN })}
        {key(<>A<small>+</small></>, `Bigger text (${size}%)`, () => setScale(stepScale(size, 1)), { className: "tk-size", disabled: size >= SCALE_MAX })}
      </div>
      {children}
    </div>
  );
}
