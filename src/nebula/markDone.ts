// Done on a thread's dot (S127): a thread at rest with nothing left to
// decide is archived, with an Undo that brings it back where it was. The
// click is checked against the thread as it is then, not as it was when the
// check appeared: one that started working or asked something since stays.
// What it does to the world comes in as deps, so it's tested under Node.
import type { AgentStatus } from "./types";
import { dotAction, type DotExtras } from "./statusShape.ts";

/** The thread as Done needs it, read again at the click. */
export interface DoneThread {
  id: string;
  name: string;
  status: AgentStatus;
  unseen: boolean;
  archived: boolean;
}

export interface DoneDeps {
  /** The thread now, and what the dot would offer it now; null when it's gone. */
  now: (id: string) => { agent: DoneThread; extras: DotExtras } | null;
  /** A daemon request (client.ts's request). */
  request: (variant: "ArchiveAgent" | "UnarchiveAgent", body: { id: string }) => Promise<unknown>;
  /** The notice at the window's foot (notices.ts). */
  flash: (text: string, ms?: number, action?: { label: string; run: () => void } | null) => void;
  /** The thread open on screen, by agent id; null for none or a shell. */
  openId: () => string | null;
  /** Open the thread below the closed one (recentThreads.ts afterClosing). */
  moveOn: () => void;
  /** Open this thread. */
  open: (id: string) => void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** How long the notice with Undo stays up. */
export const UNDO_MS = 6000;

/** Mark `id` done: archive it and offer Undo. Resolves true when it was
 *  archived. Undo unarchives it and, if it was the one open and you haven't
 *  opened another since, opens it again. `also` are the rest of its piece of
 *  work (its reviews, S161): all go together, or none when one isn't at rest. */
export async function markDone(id: string, deps: DoneDeps, also: string[] = []): Promise<boolean> {
  const got = deps.now(id);
  if (!got) return false;
  const { agent, extras } = got;
  if (dotAction(agent, extras) !== "done") {
    deps.flash(`${agent.name} isn't at rest any more, so it stays open`);
    return false;
  }
  for (const other of also) {
    const o = deps.now(other);
    if (o && !o.agent.archived && dotAction(o.agent, o.extras) !== "done") {
      deps.flash(`${o.agent.name} isn't at rest any more, so ${agent.name} stays open`);
      return false;
    }
  }
  const all = [id, ...also];
  const openId = deps.openId();
  const wasOpen = openId !== null && all.includes(openId);
  try {
    for (const each of all) await deps.request("ArchiveAgent", { id: each });
  } catch (e) {
    deps.flash(`Couldn't archive ${agent.name}: ${errText(e)}`);
    return false;
  }
  if (wasOpen) deps.moveOn();
  // What opened in its place: Undo opens it back only over that.
  const movedTo = deps.openId();
  const undo = async () => {
    try {
      for (const each of all) await deps.request("UnarchiveAgent", { id: each });
    } catch (e) {
      deps.flash(`Couldn't bring back ${agent.name}: ${errText(e)}`);
      return;
    }
    if (wasOpen && deps.openId() === movedTo) deps.open(openId);
    deps.flash(`${agent.name} is back`);
  };
  deps.flash(`Marked ${agent.name} done`, UNDO_MS, { label: "Undo", run: () => void undo() });
  return true;
}
