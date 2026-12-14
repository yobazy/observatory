// A count that rolls to its new value: each digit that changed slides out
// as the new one slides in, up when the count went up and down when it went
// down; digits that stayed hold still. Tabular figures, so nothing shifts
// sideways. Reduce motion makes it a crossfade in place (styles.css).
import { useRef } from "react";

/** `value` shown as `text` (default its digits, "99+" say). */
export function RollingNumber({ value, text = String(value), className }: { value: number; text?: string; className?: string }) {
  const last = useRef({ value, text, prev: text, up: true, n: 0 });
  if (last.current.text !== text) {
    last.current = { value, text, prev: last.current.text, up: value >= last.current.value, n: last.current.n + 1 };
  }
  const { prev, up, n } = last.current;
  // Digits line up from the right, so a 9 going to 10 rolls only the ones
  // and brings in the tens.
  const width = Math.max(text.length, prev.length);
  const now = text.padStart(width, " ");
  const was = prev.padStart(width, " ");
  return (
    <span className={`roll${className ? ` ${className}` : ""}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        {[...now].map((ch, i) =>
          ch === was[i] || n === 0 ? (
            ch !== " " && <span key={`${i}`} className="roll-digit">{ch}</span>
          ) : (
            // Keyed by the change, so each change plays from its start.
            <span key={`${i}-${n}`} className={`roll-digit is-rolling ${up ? "is-up" : "is-down"}`}>
              <span className="roll-out">{was[i]}</span>
              <span className="roll-in">{ch}</span>
            </span>
          ),
        )}
      </span>
    </span>
  );
}
