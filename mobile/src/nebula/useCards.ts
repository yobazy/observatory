// Cards in a thread and on Home (S80). The reader's: which reply can still
// be answered and its card, and what each card was answered with (from your
// message after it, or from this phone until its log has it). Home's: the
// threads whose turn ended on a card that asks you something, read once per
// status change as the desktop's Decisions does (decisions.ts), so they wait
// under Needs you with their buttons.
import { useEffect, useMemo, useState } from "react";
import { asksYou, pendingCard, readCard, type Card } from "@shared/nebula/replycard";
import type { Agent } from "@shared/nebula/types";
import type { Entry } from "@shared/nebula/transcript";
import { answeredCards, liveAsks, liveReply, quickReplies, type Picks, type Skip } from "./replyCards";
import { useSent } from "./cardPicks";
import { readTranscript } from "./client";
import { useApp } from "./store";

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
export function useThreadCards(agentId: string, entries: Entry[] | undefined, skip: Skip = NONE): ThreadCards {
  const sent = useSent(agentId);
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

/** Finished threads quiet this long aren't read: what they asked is stale. */
const STALE_MS = 3 * 24 * 3600_000;

const found = new Map<string, { at: number; got: { n: number; card: Card } | null }>();

/** The threads (not `hide`) whose latest reply waits on you to decide, with
 *  that reply's card; read again when a thread's status moves. */
export function useWaitingCards(agents: Record<string, Agent>, hide: ReadonlySet<string>): Record<string, { n: number; card: Card }> {
  const up = useApp((s) => s.socket === "up");
  const [ver, setVer] = useState(0);
  const now = Date.now();
  const idle = useMemo(
    () => Object.values(agents).filter((a) => !a.archived && !hide.has(a.id) && a.session_id && a.status === "finished" && now - a.status_changed_at < STALE_MS),
    // `now` moves every render; the agents and the hidden set are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [agents, hide],
  );
  const key = idle.map((a) => `${a.id}:${a.status_changed_at}`).join(",");
  useEffect(() => {
    if (!up) return;
    let live = true;
    const stale = idle.filter((a) => found.get(a.id)?.at !== a.status_changed_at);
    void (async () => {
      // A few at a time, the list shown after each.
      for (let i = 0; i < stale.length && live; i += 4) {
        const batch = stale.slice(i, i + 4);
        const got = await Promise.all(batch.map((a) => readTranscript(a, null).catch(() => null)));
        batch.forEach((a, j) => {
          const p = got[j] ? pendingCard(got[j]!.entries) : null;
          found.set(a.id, { at: a.status_changed_at, got: p && asksYou(p.card) ? { n: p.n, card: p.card } : null });
        });
        if (live) setVer((v) => v + 1);
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, up]);
  return useMemo(() => {
    const out: Record<string, { n: number; card: Card }> = {};
    for (const a of idle) {
      const f = found.get(a.id);
      if (f?.at === a.status_changed_at && f.got) out[a.id] = f.got;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idle, ver]);
}
