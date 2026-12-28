// Asks a Claude thread's machine to close its usage-limit menu before a
// message is typed into it, as the desktop does (src/nebula/limitMenu.ts):
// what's typed under that menu picks from it.
import { heldWhy, looksLikeMenu, type Opened } from "@shared/nebula/limitGate";
import type { Agent } from "@shared/nebula/types";
import { conn } from "./conns";
import { threadHealthOf } from "./health";
import { errText } from "./hostClient";

/** Whether `a` could have the menu up: nebula isn't told a turn cut off by a
 *  limit is over, so the thread stays "running" under it. One at rest has
 *  its message typed the moment it's tapped. */
export const mayBeAtLimit = (hostId: string, a: Agent) => a.kind === "claude" && (a.status === "running" || !!threadHealthOf(hostId, a.id)?.limit);

/** Whether its machine says `a` is stopped at a usage limit: its turn is over,
 *  though nebula still has it running. */
export const stoppedAtLimit = (hostId: string, id: string) => !!threadHealthOf(hostId, id)?.limit;

/** Why a message can't go into `a` now, or null when it can. `look` closes
 *  nothing, and only says whether the menu is up. */
export async function limitBlocks(hostId: string, a: Agent, look = false): Promise<string | null> {
  if (a.kind !== "claude" || !a.alive) return null;
  try {
    return heldWhy(await conn(hostId).invoke<Opened>("open_limit_menu", { agent: a.id, look }));
  } catch (e) {
    // Out of reach: nothing is typed, or entered, unseen.
    if (!/not available|isn't connected/.test(errText(e))) throw e;
    // Loaded only here: it brings React Native, which what sends does without.
    const { readScreen } = await import("./screen");
    const lines = await readScreen(hostId, a).catch(() => null);
    if (!lines) return "its screen can't be read";
    return looksLikeMenu(lines) ? "it's at its usage-limit menu. Answer that in its terminal" : null;
  }
}
