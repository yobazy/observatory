// Cards in a thread (S80): which reply can still be answered and its card,
// and what each card was answered with (from your message after it, or from
// this phone until its log has it). The threads whose card waits on you
// across machines are the Decisions tab's (nebula/decisions.ts, S83).
import { useMemo } from "react";
import { readCard, type Card } from "@shared/nebula/replycard";
import { threadKey } from "@shared/nebula/projectThreads";
import type { Entry } from "@shared/nebula/transcript";
import { answeredCards, liveAsks, liveReply, quickReplies, type Picks, type Skip } from "./replyCards";
import { useSent } from "./cardPicks";

export interface ThreadCards {
  /** The reply whose buttons still answer; -1 when you spoke last. */
  live: number;
  /** Its card, when it has decisions to tap or a yes/no to answer. */
  card: Card | null;
  answered: Record<number, Picks>;
  /** Quick answers this phone sent, by reply. */
  said: Record<number, string>;
}

const NONE: Skip = () => false;

/** `skip`: messages that aren't you speaking (a lead's event lines). */
export function useThreadCards(hostId: string, agentId: string, entries: Entry[] | undefined, skip: Skip = NONE): ThreadCards {
  const sent = useSent(threadKey(hostId, agentId));
  return useMemo(() => {
    const list = entries ?? [];
    const answered = answeredCards(list, skip);
    const said: Record<number, string> = {};
    let live = liveReply(list, skip);
    // Sent from here, not in its log yet: answered, no longer live.
    if (sent && sent.n === live) {
      answered[live] = sent.picks;
      if (sent.said) said[live] = sent.said;
      live = -1;
    }
    const e = live >= 0 ? list.find((x) => x.n === live) : undefined;
    const card = e ? readCard(e.text) : null;
    const takes = card && (liveAsks(card).length > 0 || quickReplies(card).length > 0);
    return { live, card: takes ? card : null, answered, said };
  }, [entries, sent, skip]);
}
