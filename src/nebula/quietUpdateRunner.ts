// Watching for a quiet moment once an update is installed (S115). The
// window's input, terminals, drags, dialogs, composers and the Mac's own idle
// time go into quietMoment() (quietUpdate.ts) every few seconds; when it
// says now, the update relaunches the app (updates.ts).
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow, Window } from "@tauri-apps/api/window";
import { isPreview } from "./client";
import { allDrafts } from "./drafts";
import { DRAFT_KEY, readDraft } from "./quickEntry";
import { pickerOpen } from "./nativeDialogs";
import { quietMoment, type Composer, type Moment } from "./quietUpdate";

const EVERY_MS = 10_000;

const launchedAt = Date.now();
let lastInputAt = launchedAt;
/** The last key or click: something you did, not a pointer passing over. */
let lastActAt = 0;
let lastTerminalAt = 0;
let lastResizeAt = 0;
let pointers = 0;
let watching = false;

/** Input anywhere in the page; keys into a terminal (xterm's own textarea)
 *  as well. Once, however often it's asked for. */
export function watchInput() {
  if (watching) return;
  watching = true;
  const input = (e: Event) => {
    lastInputAt = Date.now();
    if (e.type === "keydown" || e.type === "pointerdown") lastActAt = lastInputAt;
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
  const on: [string, EventListener][] = [
    ["keydown", input],
    ["paste", input],
    ["wheel", input],
    ["pointermove", input],
    ["pointerdown", down],
    ["pointerup", up],
    ["pointercancel", up],
    ["resize", resize],
    // Quick entry's window writes its draft as you type in it.
    ["storage", input],
  ];
  for (const [type, fn] of on) window.addEventListener(type, fn, { capture: true, passive: true });
}

/** Whether you clicked or typed in the window after `t`. */
export const actedSince = (t: number): boolean => lastActAt > t;

/** Drawn on the page now: not in something hidden, not see-through. */
function onScreen(el: Element): boolean {
  if (!el.getClientRects().length) return false;
  const s = getComputedStyle(el);
  return s.visibility !== "hidden" && s.opacity !== "0";
}

const FIELD = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], [contenteditable="true"]';

function textOf(el: Element): string {
  return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el.value : (el.textContent ?? "");
}

/** Quick entry's window is up (it hides when it loses focus, S99). When
 *  that can't be read, it counts as up. */
async function quickShown(): Promise<boolean> {
  if (isPreview()) return false;
  try {
    return (await (await Window.getByLabel("quick"))?.isVisible()) ?? false;
  } catch {
    return true;
  }
}

/** Every place unsent text could be (quietUpdate.ts writing() decides which
 *  hold the update): the field you're in, each composer marked
 *  `data-composer` (the Read view's reply box, a review's notes, a PR reply,
 *  an idea being edited), Quick entry's draft, and every thread's saved
 *  draft. A terminal's textarea is xterm's. */
async function composers(): Promise<Composer[]> {
  const out: Composer[] = Object.values(allDrafts()).map((text) => ({ kind: "draft", text, shown: false }));
  try {
    const text = readDraft(localStorage.getItem(DRAFT_KEY)).text;
    if (text.trim()) out.push({ kind: "quick", text, shown: await quickShown() });
  } catch {
    // No storage, no Quick entry draft.
  }
  const active = document.activeElement;
  if (active?.matches(FIELD) && !active.closest(".xterm")) out.push({ kind: "field", text: textOf(active), shown: true });
  for (const el of document.querySelectorAll("[data-composer]")) {
    if (el !== active) out.push({ kind: "box", text: textOf(el), shown: onScreen(el) });
  }
  return out;
}

const DIALOG = '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], dialog[open]';

/** A dialog, sheet, menu or palette showing, or a native file picker open. */
function dialogOpen(): boolean {
  return pickerOpen() || [...document.querySelectorAll(DIALOG)].some(onScreen);
}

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

/** The window has focus (natively) and the page doesn't: the in-app browser
 *  or a mockup, child webviews whose input the page never hears, has it. */
async function elsewhere(): Promise<boolean> {
  if (isPreview() || document.hasFocus()) return false;
  try {
    return await getCurrentWindow().isFocused();
  } catch {
    return true;
  }
}

/** How long the Mac has been idle (macOS; relaunch.rs), else null. */
async function systemIdleMs(): Promise<number | null> {
  if (isPreview()) return null;
  const secs = await invoke<number | null>("system_idle_secs").catch(() => null);
  return typeof secs === "number" ? secs * 1000 : null;
}

async function moment(): Promise<Moment> {
  return {
    now: Date.now(),
    launchedAt,
    hidden: await hidden(),
    elsewhere: await elsewhere(),
    systemIdleMs: await systemIdleMs(),
    lastInputAt,
    lastTerminalAt,
    lastResizeAt,
    // A held button that hasn't moved in half a minute is a missed pointerup.
    pointerDown: pointers > 0 && Date.now() - lastInputAt < 30_000,
    composers: await composers(),
    dialogOpen: dialogOpen(),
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
  watchInput();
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
  return () => window.clearInterval(every);
}
