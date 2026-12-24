// Asks a Claude thread's machine to close its usage-limit menu before a
// message is typed into it (limitGate.ts), for every way this app sends one.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { HeldAtLimit, heldWhy, looksLikeMenu, type Opened } from "./limitGate";
import { readScreen } from "./screen";
import type { Agent } from "./types";

const BUSY_MS = 2_000;
const BUSY_TRIES = 5;

/** Before `a` is typed to. `look` presses nothing, and only says whether the
 *  menu is up. */
async function ask(a: Agent, look: boolean): Promise<Opened> {
  if (a.kind !== "claude" || !a.alive || isPreview()) return { state: "none" };
  try {
    return await invoke<Opened>("open_limit_menu", { agent: a.id, look });
  } catch {
    // An older Observatory there, or one still connecting: nothing closes the
    // menu, so nothing may be typed under it.
    const lines = await readScreen(a);
    if (!lines) return { state: "odd", why: "its screen can't be read" };
    return looksLikeMenu(lines) ? { state: "odd", why: "it's at its usage-limit menu, and Observatory on its machine can't close it" } : { state: "none" };
  }
}

/** Make sure a message can go into `a`: throws HeldAtLimit, with why, when
 *  it's at a usage limit it can't be brought out of now. */
export async function clearLimitMenu(a: Agent): Promise<void> {
  let got = await ask(a, false);
  // Another is at its menu, or just typed its own message in: it's soon done.
  for (let n = 0; got.state === "busy" && n < BUSY_TRIES; n++) {
    await new Promise((r) => setTimeout(r, BUSY_MS));
    got = await ask(a, false);
  }
  const why = heldWhy(got);
  if (why) throw new HeldAtLimit(`${a.name} is stopped at a usage limit: ${why}`, { cause: why });
}

/** Whether the menu is up now. It can come a few seconds after the limit is
 *  reached, under a message already typed: Enter would pick from it. */
export const limitMenuUp = async (a: Agent): Promise<boolean> => (await ask(a, true)).state !== "none";

/** Throws when the menu came up under what was just typed. */
export async function beforeEnter(a: Agent): Promise<void> {
  if (await limitMenuUp(a)) throw new Error(`${a.name} reached its usage limit as this was typed. It wasn't sent, and may be in its input box`);
}
