// A thread on a machine this Mac can't reach (S130): the reply box waits,
// and this card over it says since when, why and Check again. It goes by
// itself once the machine's connection is back. The words are
// offlineThread.ts's; the look is the limit card's (LimitCard.tsx).
import { useRef } from "react";
import { sameFields, useStore } from "../../nebula/store";
import { isIdle } from "../../nebula/queue";
import { retryHub } from "../../nebula/hubs";
import { offlineTitle, offlineWhy, sendGate, type Gate } from "../../nebula/offlineThread";
import type { HubLink } from "../../nebula/remote";
import type { Agent } from "../../nebula/types";
import { checkNow } from "../../web/machineWatch";
import { POP_EXIT, useExit } from "../useExit";
import { useLostWhy } from "../useLostWhy";
import "./context.css";

/** The machine a thread is on, while it's out of reach. */
export type Lost = { machine: string; link: HubLink | undefined };

/** Whether a reply sends now, queues, or can't go (offlineThread.ts), and the
 *  machine that's out of reach, if that's why. */
export function useSendGate(agent: Agent, atPrompt: boolean, queued: number): Gate & { lost: Lost | null } {
  const { machine, link } = useStore((s) => {
    const machine = s.machineOf[agent.id] ?? null;
    return { machine, link: machine ? s.hubs[machine] : undefined };
  }, sameFields);
  const gate = sendGate({ idle: isIdle(agent), atPrompt, queued, machine, link });
  return { ...gate, lost: gate.blocked && machine ? { machine, link } : null };
}

export function OfflineCard({ machine, link }: Lost) {
  const url = link?.url;
  const { health: h, online, lowMemory } = useLostWhy(machine, url);
  const box = useRef<HTMLDivElement>(null);
  useExit(box, `offline-${machine}`, POP_EXIT);
  const checking = link?.state === "connecting" || !!h?.busy;
  return (
    <div ref={box} className="rd-limit rd-offline" role="status">
      <span className="rd-offline-words">
        <span className="rd-limit-title">{offlineTitle(machine, link?.since ?? null, Date.now())}</span>
        <span className="rd-offline-why">{lowMemory ? `${machine} was low on memory at the last check. Retrying…` : offlineWhy(h?.state, online)}</span>
      </span>
      <span className="rd-limit-acts">
        <button
          className="btn btn-sm"
          disabled={checking}
          onClick={() => {
            retryHub(machine);
            if (url) void checkNow(url, true);
          }}
          title={`Look for ${machine} now, rather than at the next retry`}
        >
          {checking ? "Checking…" : "Check again"}
        </button>
      </span>
    </div>
  );
}
