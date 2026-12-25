// What a reply's blocks know of the reply they're in: whether it still takes
// answers, its decisions and what's picked on them, how what you put in goes
// out, and what you've put in so far, kept as a draft's words are.
import { createContext, useContext, useState } from "react";
import type { Ask } from "../../nebula/replycard";
import { putSaid } from "../../nebula/drafts";
import { heldIn, holdIn } from "../../nebula/blockHeld";
import type { Said, Values } from "../../nebula/blockForm";

export interface BlockHome {
  /** The reply, among every thread's: what you put in is kept by it. */
  id: string;
  /** The thread it's from. */
  from: string;
  /** It's the latest reply, and still takes an answer. */
  live: boolean;
  asks: readonly Ask[];
  picks: Record<number, string>;
  pick?: (n: number, letter: string) => void;
  /** Your message after it, or on its way, for what it was answered with. */
  said: string | null;
  /** Sends `text` with whatever is picked and typed. Without one, what you
   *  put in shows in the reply box as you go, to send from there. */
  send?: (text: string) => void;
  /** What that box holds. */
  box?: string;
  /** Puts it there, when it isn't the thread's own box (a card in Decisions). */
  put?: (b: Said) => void;
  /** Sends every form on the card with the picks, when there's more than one
   *  thing to answer: the card then has one button for all of it. */
  sendAll?: () => void;
}

const nobody: BlockHome = { id: "", from: "", live: false, asks: [], picks: {}, said: null };
export const BlockHomeContext = createContext<BlockHome>(nobody);

/** Puts what a block says in the reply box. */
export function usePut(): (b: Said) => void {
  const { put, from } = useContext(BlockHomeContext);
  return put ?? ((b) => putSaid(from, b));
}

/** What you've put in the block whose text is `raw`. */
export function useKept(raw: string): [Values, (v: Values) => void] {
  const { id } = useContext(BlockHomeContext);
  const [values, set] = useState<Values>(() => heldIn(id, raw));
  return [
    values,
    (v) => {
      holdIn(id, raw, v);
      set(v);
    },
  ];
}
