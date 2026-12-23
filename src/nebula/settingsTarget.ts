// Taking Settings to one row (openSettings in store.ts): wait for it to be
// on screen, scroll to it and tint it for a moment. A row can mount late
// (settings still loading, a lead's state arriving), so it's watched for up
// to five seconds; one folded away under a switch is shown by that switch.
// The row's control takes the keyboard.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// components/settings/navigation/settings-deep-link-target-watcher.ts and
// components/settings/section-layout/settings-target-highlight.ts
import { reducedMotion } from "./reducedMotion.ts";

const WAIT_MS = 5000;
/** How long what opened Settings takes to go and hand the focus back. */
const FOCUS_MS = 250;
/** How long the tint stays; the CSS fades it over its last part. */
export const TINT_MS = 3000;
const TINT = "is-target";

/** A row's control, the picked one of a set of radios, else its first: not a button in its text, nor its ↺. */
export const controlOf = (row: HTMLElement) =>
  row.querySelector<HTMLElement>("[role=radio][aria-checked=true]") ??
  [...row.querySelectorAll<HTMLElement>("input, select, textarea, button")].find((c) => !c.closest(".setting-text") && !c.classList.contains("setting-reset"));

const rowIn = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`[data-setting="${CSS.escape(id)}"]`);

/** Watch `root` for the row `id` (or, when it isn't rendered, `parent`'s),
 *  and show it once it's there. Your own click or key while waiting gives up
 *  on it, so it never jumps out from under you. Returns the cancel. */
export function goToRow(root: HTMLElement, id: string, parent?: string): () => void {
  let done = false;
  let tintTimer: ReturnType<typeof setTimeout> | null = null;
  let focusTimer: ReturnType<typeof setTimeout> | undefined;
  let shown: HTMLElement | null = null;
  const owner = root.ownerDocument;
  // Not where there's no pointer to hover with: a phone would open its keyboard.
  const pointer = () => owner.defaultView?.matchMedia("(hover: hover)").matches ?? false;
  const searchBox = () => owner.querySelector<HTMLElement>(".settings-search");
  const stopWatching = () => {
    done = true;
    observer.disconnect();
    clearTimeout(timeout);
    owner.removeEventListener("pointerdown", stopWatching, true);
    owner.removeEventListener("keydown", stopWatching, true);
  };
  const check = () => {
    if (done) return;
    const row = rowIn(root, id) ?? (parent ? rowIn(root, parent) : null);
    if (!row) return;
    stopWatching();
    shown = row;
    const still = reducedMotion();
    row.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    // Again from the start, when it's the row tinted a moment ago.
    row.classList.remove(TINT);
    void row.offsetWidth;
    row.classList.add(TINT);
    tintTimer = setTimeout(() => row.classList.remove(TINT), TINT_MS);
    // And the keyboard is on its control, so Space flips the switch you
    // searched for instead of Tab walking the whole list of sections first:
    // once what opened it (⌘K) has gone and handed the focus back. A row with
    // nothing to press leaves it with the search box, so typing still searches.
    focusTimer = setTimeout(() => {
      if (pointer()) (controlOf(row) ?? searchBox())?.focus({ preventScroll: true });
    }, FOCUS_MS);
  };
  const observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true });
  const timeout = setTimeout(() => {
    stopWatching();
    // It never came: the keyboard goes where it starts when Settings opens.
    if (pointer() && owner.activeElement === owner.body) searchBox()?.focus({ preventScroll: true });
  }, WAIT_MS);
  owner.addEventListener("pointerdown", stopWatching, true);
  owner.addEventListener("keydown", stopWatching, true);
  check();
  return () => {
    clearTimeout(focusTimer);
    stopWatching();
    if (tintTimer) clearTimeout(tintTimer);
    shown?.classList.remove(TINT);
  };
}
