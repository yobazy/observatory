// Catch me up, over the reply box: a fresh card on where the thread stands.
import { useEffect, useMemo, useState } from "react";
import { enqueue, queuedSentAt, type Queued } from "../../nebula/queue";
import { flash, getState } from "../../nebula/store";
import { CATCH_UP } from "../../nebula/replycard";
import type { Entry } from "../../nebula/transcript";
import type { Agent } from "../../nebula/types";

/** Catch me up: asks for a fresh card, where it stands and every decision
 *  still open. It stays busy until a reply follows your ask, or the agent
 *  stops after it went out. A queued ask goes out when the turn before it
 *  ends; taken back or edited instead, it's not coming. `hidden` while the
 *  thread waits on a choice: it stays mounted, so it still knows it asked. */
export function CatchUp({
  hidden,
  agent,
  entries,
  queue,
  turnEndedAt,
}: {
  hidden: boolean;
  agent: Agent;
  entries: Entry[];
  queue: Queued[] | undefined;
  turnEndedAt: number | null;
}) {
  // Asked after this entry, at this time; `queued` is its id in the queue.
  const [catching, setCatching] = useState<{ after: number; at: number; queued: string | null } | null>(null);
  const caughtUp = useMemo(() => {
    if (catching === null) return false;
    const { queued } = catching;
    const sent = queued === null ? catching.at : queuedSentAt(queued);
    if (sent === undefined) return !(queue ?? []).some((q) => q.id === queued);
    const ask = entries.find((e) => e.kind === "you" && e.n > catching.after && e.text.trim() === CATCH_UP);
    if (ask && entries.some((e) => e.kind === "claude" && e.n > ask.n)) return true;
    return agent.status !== "running" && agent.status_changed_at > sent;
  }, [catching, queue, entries, agent.status, agent.status_changed_at]);
  useEffect(() => {
    if (caughtUp) setCatching(null);
  }, [caughtUp]);
  const busy = catching !== null;
  if (hidden) return null;
  return (
    <button
      className={`link-btn rd-catchup${busy ? " is-busy" : ""}`}
      disabled={busy}
      aria-busy={busy}
      onClick={() => {
        const asked = { after: entries[entries.length - 1].n, at: Date.now(), queued: null };
        setCatching(asked);
        void enqueue(agent, CATCH_UP, { turnEndedAt }).then(
          (how) => {
            // The ask just went on the end of the queue.
            const id = getState().queue[agent.id]?.at(-1)?.id ?? null;
            if (how === "queued") setCatching((c) => (c === asked ? { ...asked, queued: id } : c));
            flash(how === "queued" ? `Queued for ${agent.name}: catch you up` : `Asked ${agent.name} to catch you up`);
          },
          () => {
            setCatching(null);
            flash(`Couldn't ask ${agent.name} to catch you up`, 6000);
          },
        );
      }}
      title={busy ? `${agent.name} is writing you a fresh card` : "Ask for a fresh card: where it stands, and every decision still open"}
    >
      <span className="rd-catchup-icon" aria-hidden>
        ↻
      </span>{" "}
      {busy ? "Catching you up…" : "Catch me up"}
    </button>
  );
}
