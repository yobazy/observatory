// What a reply's blocks know of the reply they're in, as on the desktop
// (src/components/blocks/context.ts): whether it still takes an answer, its
// decisions and what's picked, and what you've put in so far.
import { createContext, useContext, useSyncExternalStore } from "react";
import { heldChanges, heldIn, holdIn, onHeld } from "@shared/nebula/blockHeld";
import type { Values } from "@shared/nebula/blockForm";
import type { Ask } from "@shared/nebula/replycard";
import type { Picks } from "@/nebula/replyCards";

export interface BlockHome {
  hostId: string;
  /** The thread it's from. */
  agentId: string;
  /** What you put in is kept by it (nebula/replyBlocks.ts's blocksId). */
  id: string;
  /** It's the latest reply, and still takes an answer. */
  live: boolean;
  /** Nothing you've said comes after it: its next steps are still offered,
   *  whether or not it takes an answer. */
  latest: boolean;
  asks: readonly Ask[];
  picks: Picks;
  pick?(n: number, letter: string): void;
  /** Your message after it, or on its way. */
  said: string | null;
  /** `said` is in a message that didn't go, waiting on Retry or Edit. */
  waits?: boolean;
  /** Sends every form as it stands, with the picks and the note. Without
   *  one the card's own button does (the Decisions tab). */
  send?(): void;
}

const nobody: BlockHome = { hostId: "", agentId: "", id: "", live: false, latest: false, asks: [], picks: {}, said: null };
export const BlockHomeContext = createContext<BlockHome>(nobody);
export const useBlockHome = () => useContext(BlockHomeContext);

/** What you've put in the block whose text is `raw`. */
export function useHeld(raw: string): [Values, (v: Values) => void] {
  const { id } = useBlockHome();
  useSyncExternalStore(onHeld, heldChanges, heldChanges);
  return [heldIn(id, raw), (v) => holdIn(id, raw, v)];
}
