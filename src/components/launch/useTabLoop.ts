// Tab stays inside a dialog (New task's): past its last control it comes
// back to the first, and ⇧Tab from the first goes to the last, instead of
// wandering into the window underneath.
import type { KeyboardEvent } from "react";

const STOPS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export function tabLoop(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== "Tab" || e.altKey || e.metaKey || e.ctrlKey) return;
  const stops = [...e.currentTarget.querySelectorAll<HTMLElement>(STOPS)].filter((el) => el.offsetParent !== null);
  if (!stops.length) return;
  const first = stops[0];
  const last = stops[stops.length - 1];
  const at = document.activeElement;
  if (e.shiftKey ? at === first || at === e.currentTarget : at === last) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}
