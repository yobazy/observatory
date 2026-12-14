// Watching for a quiet moment once an update is installed (S115). The
// window's focus, input, terminals, drags, dialogs and unsent text go into
// quietMoment() (quietUpdate.ts) every few seconds; when it says now, the
// update relaunches the app (updates.ts).
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPreview } from "./client";
import { allDrafts } from "./drafts";
import { DRAFT_KEY, readDraft } from "./quickEntry";
import { quietMoment, type Moment } from "./quietUpdate";

const EVERY_MS = 10_000;

const launchedAt = Date.now();
let lastInputAt = launchedAt;
let lastTerminalAt = 0;
let lastResizeAt = 0;
let blurredAt: number | null = null;
let pointers = 0;

/** Input anywhere in the window; keys into a terminal (xterm's own textarea) as well. */
function watchInput(): () => void {
  const input = (e: Event) => {
    lastInputAt = Date.now();
    // A drag that ended outside the window never sent its pointerup.
    if (e.type === "pointermove" && (e as PointerEvent).buttons === 0) pointers = 0;
    // ⌘-keys are the app's shortcuts, whatever has focus; the rest type.
    if ((e.type === "keydown" && !(e as KeyboardEvent).metaKey) || e.type === "paste") {
      const at = e.target instanceof Element ? e.target : null;
      if (at?.closest(".xterm")) lastTerminalAt = lastInputAt;
    }
  };
  const down = (e: Event) => {
    input(e);
    pointers++;
  };
  const up = () => (pointers = Math.max(0, pointers - 1));
  const resize = () => (lastResizeAt = Date.now());
  // The window's own, not a field's: those reach a capturing listener too.
  const blur = (e: Event) => e.target === window && (blurredAt = Date.now());
  const focus = (e: Event) => e.target === window && (blurredAt = null);
  if (!document.hasFocus()) blurredAt = launchedAt;
  const on: [EventTarget, string, EventListener][] = [
    [window, "keydown", input],
    [window, "paste", input],
    [window, "wheel", input],
    [window, "pointermove", input],
    [window, "pointerdown", down],
    [window, "pointerup", up],
    [window, "pointercancel", up],
    [window, "resize", resize],
    [window, "blur", blur],
    [window, "focus", focus],
    // Quick entry's window writes its draft as you type in it.
    [window, "storage", input],
  ];
  for (const [t, type, fn] of on) t.addEventListener(type, fn, { capture: true, passive: true });
  return () => on.forEach(([t, type, fn]) => t.removeEventListener(type, fn, { capture: true }));
}

const FIELD = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], [contenteditable="true"]';

function textOf(el: Element): string {
  return (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el.value : el.textContent ?? "").trim();
}

/** Unsent text: reply-box drafts, Quick entry's, the field you're in, and
 *  any composer with words in it. Settings' own boxes hold saved values, and
 *  a terminal's textarea is xterm's. */
function unsent(): number {
  let n = Object.values(allDrafts()).filter((t) => t.trim()).length;
  try {
    if (readDraft(localStorage.getItem(DRAFT_KEY)).text.trim()) n++;
  } catch {
    // No storage, no Quick entry draft.
  }
  const active = document.activeElement;
  if (active?.matches(FIELD) && !active.closest(".xterm") && textOf(active)) n++;
  for (const el of document.querySelectorAll<HTMLTextAreaElement>("textarea")) {
    if (el === active || el.readOnly || el.disabled || el.closest(".xterm, .settings")) continue;
    if (el.value.trim()) n++;
  }
  return n;
}

const DIALOG = '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], dialog[open]';

/** The window can't be seen: closed to the menu bar, minimised or covered. */
async function hidden(): Promise<boolean> {
  if (document.visibilityState === "hidden") return true;
  if (isPreview()) return false;
  try {
    const w = getCurrentWindow();
    return !(await w.isVisible()) || (await w.isMinimized());
  } catch {
    // Unsure: it's being looked at.
    return false;
  }
}

async function moment(): Promise<Moment> {
  return {
    now: Date.now(),
    launchedAt,
    hidden: await hidden(),
    focused: document.hasFocus(),
    blurredAt,
    lastInputAt,
    lastTerminalAt,
    lastResizeAt,
    // A held button that hasn't moved in half a minute is a missed pointerup.
    pointerDown: pointers > 0 && Date.now() - lastInputAt < 30_000,
    unsent: unsent(),
    dialogOpen: !!document.querySelector(DIALOG),
  };
}

/** Whether this moment is quiet, read afresh. */
export async function quietNow(): Promise<boolean> {
  return quietMoment(await moment()).go === "now";
}

/** Mount once. While `wanted()` (an update is ready and may apply itself),
 *  `apply` runs at the first quiet moment. It returns false when it failed
 *  (the checkpoint didn't save, the relaunch didn't happen), and then the
 *  next try waits ten minutes. */
export function watchQuietMoment(wanted: () => boolean, apply: () => Promise<boolean>): () => void {
  const stop = watchInput();
  let busy = false;
  let notBefore = 0;
  const tick = async () => {
    if (busy || !wanted() || Date.now() < notBefore || !(await quietNow())) return;
    busy = true;
    try {
      if (!(await apply())) notBefore = Date.now() + 10 * 60_000;
    } finally {
      busy = false;
    }
  };
  const every = window.setInterval(() => void tick(), EVERY_MS);
  return () => {
    stop();
    window.clearInterval(every);
  };
}
