// The browser side of motion.ts: the system's Reduce motion, read live,
// and the spring easings in the form this WebKit understands. motion.ts
// stays free of the DOM for the phone; this one is the desktop's and the
// phone web view's.
import { useSyncExternalStore } from "react";
import { EASE, EASE_FALLBACK } from "./motion.ts";

const QUERY = "(prefers-reduced-motion: reduce)";
const query = typeof window !== "undefined" && window.matchMedia ? window.matchMedia(QUERY) : null;

/** Whether Reduce motion is on, now. For code that moves things itself;
 *  in a component use useReducedMotion, which re-renders when it changes. */
export function reducedMotion(): boolean {
  return query?.matches ?? false;
}

/** Calls `changed` whenever Reduce motion is turned on or off; returns
 *  the way to stop. */
export function onReducedMotion(changed: () => void): () => void {
  query?.addEventListener("change", changed);
  return () => query?.removeEventListener("change", changed);
}

/** The system's Reduce motion, kept up to date. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(onReducedMotion, reducedMotion, () => false);
}

const linearOk = typeof CSS !== "undefined" && CSS.supports?.("transition-timing-function", "linear(0, 1)");

/** A spring's easing for element.animate() or an inline transition, the
 *  same as the CSS --ease-* token. */
export function ease(kind: keyof typeof EASE): string {
  return linearOk ? EASE[kind] : EASE_FALLBACK[kind];
}
