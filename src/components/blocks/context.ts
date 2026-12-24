// What a reply's blocks know of the reply they're in: whether it still takes
// answers, its decisions and what's picked on them, how what you put in goes
// out, and what you've put in so far, kept as a draft's words are.
import { createContext, useContext, useState } from "react";
import type { Ask } from "../../nebula/replycard";
import { keptPicks } from "../../nebula/keptPicks";
import { addParagraph } from "../../nebula/drafts";
import type { Values } from "../../nebula/blockForm";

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
  /** Your message after it, for what it was answered with. */
  said: string | null;
  /** Sends `text` with whatever is picked and typed. Without one it goes in
   *  the reply box instead. */
  send?: (text: string) => void;
  /** Where that box is, when it isn't the thread's own (a card in Decisions). */
  put?: (text: string) => void;
  /** Sends every form on the card with the picks. Its forms have no button of
   *  their own then: the card has one for all of it. */
  sendAll?: () => void;
}

const nobody: BlockHome = { id: "", from: "", live: false, asks: [], picks: {}, said: null };
export const BlockHomeContext = createContext<BlockHome>(nobody);

/** How a block's own button hands over what you put in. */
export function useSay(): { label: string; title: string; say: (text: string) => void } {
  const { send, put, from } = useContext(BlockHomeContext);
  return send
    ? { label: "Send", title: "Send it now, with anything picked or typed", say: send }
    : { label: "Add to reply", title: "Put it in the reply box, to send from there", say: put ?? ((text) => addParagraph(from, text)) };
}

const kept = keptPicks<Values>("observatory.blocks", (v) => !Object.keys(v).length);

/** A short name for a block's text, so two in a reply are kept apart. */
const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

const keyOf = (id: string, raw: string) => `${id}:${hash(raw)}`;

/** What you've put in it, read as it is now. */
export const keptValues = (id: string, raw: string): Values => kept.get(keyOf(id, raw)) ?? {};

/** What you've put in the block whose text is `raw`. */
export function useKept(raw: string): [Values, (v: Values) => void] {
  const { id } = useContext(BlockHomeContext);
  const key = keyOf(id, raw);
  const [values, set] = useState<Values>(() => kept.get(key) ?? {});
  return [
    values,
    (v) => {
      kept.set(key, v);
      set(v);
    },
  ];
}
