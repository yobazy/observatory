// Cards in a thread and on Home (S80). The reader's: which reply can still
// be answered and its card, and what each card was answered with (from your
// message after it, or from this phone until its log has it). Home's: the
// threads on every machine whose turn ended on a card that asks you
// something, read once per status change as the desktop's Decisions does
// (decisions.ts), so they wait under Needs you with their buttons.
import { useEffect, useMemo, useState } from "react";
import { asksYou, pendingCard, readCard, type Card } from "@shared/nebula/replycard";
import { threadKey } from "@shared/nebula/projectThreads";
import type { Entry } from "@shared/nebula/transcript";
import { answeredCards, liveAsks, liveReply, quickReplies, type Picks, type Skip } from "./replyCards";
import { useSent } from "./cardPicks";
import { conn } from "./client";
import { useApp } from "./store";
import type { HostMachine } from "./fleet";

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

/** Finished threads quiet this long aren't read: what they asked is stale. */
const STALE_MS = 3 * 24 * 3600_000;

export interface WaitingCard {
  hostId: string;
  n: number;
  card: Card;
}

const found = new Map<string, { at: number; got: { n: number; card: Card } | null }>();

/** The threads on every reached machine (not `hide`, by threadKey) whose
 *  latest reply waits on you to decide, with that reply's card, by
 *  threadKey; read again when a thread's status moves. */
export function useWaitingCards(machines: HostMachine[], hide: ReadonlySet<string>): Record<string, WaitingCard> {
  const live = useApp((s) => s.live);
  const [ver, setVer] = useState(0);
  const idle = useMemo(() => {
    const now = Date.now();
    return machines.flatMap((m) =>
      live[m.hostId]?.socket !== "up"
        ? []
        : Object.values(m.world.agents)
            .filter((a) => !a.archived && a.session_id && a.status === "finished" && now - a.status_changed_at < STALE_MS)
            .map((agent) => ({ hostId: m.hostId, agent, key: threadKey(m.hostId, agent.id) }))
            .filter((t) => !hide.has(t.key)),
    );
  }, [machines, live, hide]);
  const stamp = idle.map((t) => `${t.key}:${t.agent.status_changed_at}`).join(",");
  useEffect(() => {
    let on = true;
    const stale = idle.filter((t) => found.get(t.key)?.at !== t.agent.status_changed_at);
    void (async () => {
      // A few at a time, the list shown after each.
      for (let i = 0; i < stale.length && on; i += 4) {
        const batch = stale.slice(i, i + 4);
        const got = await Promise.all(batch.map((t) => conn(t.hostId).readTranscript(t.agent, null).catch(() => null)));
        batch.forEach((t, j) => {
          const p = got[j] ? pendingCard(got[j]!.entries) : null;
          found.set(t.key, { at: t.agent.status_changed_at, got: p && asksYou(p.card) ? { n: p.n, card: p.card } : null });
        });
        if (on) setVer((v) => v + 1);
      }
    })();
    return () => {
      on = false;
    };
    // The stamp says when what's read has moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);
  return useMemo(() => {
    const out: Record<string, WaitingCard> = {};
    for (const t of idle) {
      const f = found.get(t.key);
      if (f?.at === t.agent.status_changed_at && f.got) out[t.key] = { hostId: t.hostId, ...f.got };
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idle, ver]);
}
