// On a card in Decisions whose answer isn't there yet: it's waiting its turn,
// or its thread doesn't have it, why, and what to do (answerSend.ts).
import { underWay } from "../nebula/answerOut";
import type { Outgoing } from "../nebula/answerSend";

export function NotThere({ out, onOpen }: { out: Outgoing; onOpen: () => void }) {
  if (underWay(out.phase)) return null;
  if (out.phase === "queued")
    return (
      <p className="inbox-out is-queued" role="status">
        Your message waits in {out.name}'s queue. It goes when its turn ends.
      </p>
    );
  return (
    <div className="inbox-out" role="alert">
      <p>
        <b>{out.phase === "failed" ? "Your answer didn't go." : `Your answer hasn't shown up in ${out.name}.`}</b> {out.why ?? "It didn't go"}. What you picked and wrote is still here.
      </p>
      <button className="btn btn-sm" onClick={onOpen}>
        Look in the thread
      </button>
    </div>
  );
}
