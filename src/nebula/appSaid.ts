// Telling the assistant's serve what you send it (S175): it opens things on
// this app only in a turn that began with words an app says you sent
// (src-tauri/src/assistant/drive/). What the app types by itself (a lead's
// NUDGE, a continue after a limit) is never told, so it opens nothing.
import { IS_WEB } from "../web/platform";
import { APP_NOTE, newDevice, type AppHere, type Wrote } from "./appDrive.ts";
import { assistantNow } from "./assistantHere";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { getState, type State } from "./store";

export const HERE: AppHere = { device: newDevice(), name: IS_WEB ? "the web app" : "the Mac app" };
/** Typing to the assistant waits this long at most for its serve to hear so. */
const TELL_MS = 1_500;
const MOST = 20;

/** What's on screen, in words that change when it does. */
export function screenOf(s: State = getState()): string {
  if (s.view === "settings") return `settings:${s.settingsTab}`;
  return s.view === "sessions" ? `sessions:${s.selectedProject}:${JSON.stringify(s.selectedSession)}` : s.view;
}

/** Messages you pressed Send on, until they're typed. */
let pressed: { agentId: string; text: string; at: number }[] = [];
/** The last one its serve was told. */
let told: (typeof pressed)[number] | null = null;
let wrote: Wrote | null = null;
/** The last message of yours typed to the assistant from here. */
export const lastWrote = () => wrote;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** You sent `text` to `agentId`, `at` (now unless it waited). */
export function pressedSend(agentId: string, text: string, at = Date.now()) {
  if (assistantNow()?.agent.id !== agentId) return;
  pressed = [...pressed, { agentId, text: oneLine(text), at }].slice(-MOST);
}

/** Its serve told `note`; a serve too old for it, or away, isn't waited on. */
export const tellServe = (machine: string | null, note: Record<string, unknown>): Promise<void> =>
  isPreview() ? Promise.resolve() : invokeOn(machine, APP_NOTE, { note }).then(() => undefined, () => undefined);

/** Take back act `id`: false when its serve had already sent it on. */
export const undoAct = (machine: string | null, id: number): Promise<boolean> => invokeOn(machine, APP_NOTE, { note: { undo: { id } } }).then((ok) => ok === true, () => false);

/** `text` wasn't typed after all, and will be tried again: told again then. */
export function untold(agentId: string, text: string) {
  const words = oneLine(text);
  if (told?.agentId === agentId && told.text === words) pressed = [...pressed, told].slice(-MOST);
  told = null;
}

/** `text` is about to be typed into `agentId`: when that's the assistant and
 *  you sent it, its serve hears so first. Null for anything else. */
export function tellSaid(agentId: string, text: string): Promise<void> | null {
  const words = oneLine(text);
  const it = pressed.find((p) => p.agentId === agentId && p.text === words);
  if (!it) return null;
  pressed = pressed.filter((p) => p !== it);
  const to = assistantNow();
  // This Mac's own app has no serve to tell.
  if (to?.agent.id !== agentId || (!to.machine && !IS_WEB)) return null;
  told = it;
  wrote = { at: it.at, screen: screenOf() };
  return Promise.race([tellServe(to.machine, { said: { ...HERE, text } }), new Promise<void>((r) => setTimeout(r, TELL_MS))]);
}
