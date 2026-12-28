// The foot of the Inbox: what you put off with Later, and what you answered
// in the last day, both folded. A row opens its thread.
import { openWaiting } from "./InboxHead";
import { Group } from "./Group";
import { ResolvedRow } from "./InboxRail";
import { useAskedLine } from "./askedLine";
import { backWhen } from "../nebula/laterTimes";
import { useLater } from "../nebula/laterStore";
import { useResolved } from "../nebula/resolvedStore";
import { decisionKey, type Waiting } from "../nebula/waiting";

const LIMIT = 5;

export function InboxAside({ off }: { off: Waiting[] }) {
  const later = useLater();
  const done = useResolved();
  if (!off.length && !done.length) return null;
  return (
    <div className="feed-aside">
      {off.length > 0 && (
        <Group id="inbox.later" title="Later" items={off} limit={LIMIT} folded hint="Put off until the time each one says, or until its thread asks something else">
          {(ws) => ws.map((w) => <LaterRow key={w.agent.id} waiting={w} until={later.until(decisionKey(w.agent.id, w))} />)}
        </Group>
      )}
      {done.length > 0 && (
        <Group id="inbox.resolved" title="Resolved" items={done} limit={LIMIT} folded hint="What you answered in the last 24 hours, here or in a thread">
          {(rs) => rs.map((r) => <ResolvedRow key={`${r.id}@${r.at}`} r={r} />)}
        </Group>
      )}
    </div>
  );
}

function LaterRow({ waiting, until }: { waiting: Waiting; until: string | null }) {
  const line = useAskedLine(waiting);
  return (
    <button type="button" className="inbox-row is-later" onClick={() => openWaiting(waiting)} title={line}>
      <span className="inbox-row-top">
        <span className="inbox-row-name">{waiting.agent.name}</span>
      </span>
      <span className="inbox-row-q">{line}</span>
      {until && (
        <span className="inbox-row-meta">
          <span className="inbox-row-tag">back {backWhen(until, new Date())}</span>
        </span>
      )}
    </button>
  );
}
