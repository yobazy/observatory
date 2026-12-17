// Esc closes the dialog on top, and only that one: dialogs stack (an idea
// over New task, a confirm over the Threads page), and each used to listen
// on its own, so one press closed the one underneath.
import { useEffect, useRef } from "react";
import { modalOpen } from "../nebula/reducedMotion";

const stack: symbol[] = [];
/** Presses a dialog has taken: closing it mustn't hand them to the next one down. */
const taken = new WeakSet<Event>();

/** Whether this Esc is a dialog's, for what lies under them all. */
export const escTaken = (e: Event) => taken.has(e) || modalOpen(".scrim");

export function useTopEscape(close: () => void) {
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    const me = Symbol();
    stack.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || taken.has(e) || stack[stack.length - 1] !== me) return;
      taken.add(e);
      fn.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      stack.splice(stack.indexOf(me), 1);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
}
