// A count that rolls to its new value: each digit that changed slides out
// as the new one slides in, up when the count went up and down when it went
// down; digits that stayed hold still. Tabular figures, so nothing shifts
// sideways. With `fade` (and under Reduce motion) it crossfades in place
// instead (styles.css). Once a change has played it's plain digits again.
import { useEffect, useRef, useState } from "react";
import { T } from "../nebula/motion";

/** `value` shown as `text` (default its digits, "99+" say). */
export function RollingNumber({ value, text = String(value), fade, className }: { value: number; text?: string; fade?: boolean; className?: string }) {
  const last = useRef({ value, text, prev: text, up: true, n: 0 });
  if (last.current.text !== text) {
    last.current = { value, text, prev: last.current.text, up: value >= last.current.value, n: last.current.n + 1 };
  }
  const { prev, up, n } = last.current;
  // The change that has finished playing.
  const [played, setPlayed] = useState(0);
  const still = n === played;
  // Out of sight (a hidden rail, a background tab) no animation ends: it
  // settles by the clock too.
  useEffect(() => {
    if (still) return;
    const t = window.setTimeout(() => setPlayed(n), T.ui + 50);
    return () => window.clearTimeout(t);
  }, [n, still]);
  // Digits line up from the right, so a 9 going to 10 rolls only the ones
  // and brings in the tens, and 10 going to 9 rolls the tens away.
  const width = Math.max(text.length, prev.length);
  const now = text.padStart(width, " ");
  const was = prev.padStart(width, " ");
  return (
    <span className={`roll${fade ? " is-fade" : ""}${className ? ` ${className}` : ""}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden onAnimationEnd={(e) => e.target instanceof Element && e.target.classList.contains("roll-in") && setPlayed(n)}>
        {still
          ? text
          : [...now].map((ch, i) =>
              ch === was[i] ? (
                ch !== " " && (
                  <span key={i} className="roll-digit">
                    {ch}
                  </span>
                )
              ) : (
                // Keyed by the change, so each change plays from its start.
                <span key={`${i}-${n}`} className={`roll-digit is-rolling ${up ? "is-up" : "is-down"}`}>
                  <span className="roll-out">{was[i].trim()}</span>
                  <span className="roll-in">{ch.trim()}</span>
                </span>
              ),
            )}
      </span>
    </span>
  );
}
