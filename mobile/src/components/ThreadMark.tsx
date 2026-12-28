// Where a thread stands, as one mark: the Tasks rows' own (TaskGlyph) on
// every list and header that names a thread, so a finished one you haven't
// read, a prompt or a usage limit looks the same wherever it's met.
import { asShown } from "@shared/nebula/toParent";
import { memo } from "react";
import { threadKey } from "@shared/nebula/projectThreads";
import { stateOf } from "@shared/nebula/taskStates";
import type { Agent } from "@shared/nebula/types";
import { useAsks } from "@/nebula/decisions";
import { liveOf, useApp } from "@/nebula/store";
import { statusNow, useStanding } from "@/nebula/threadState";
import { TaskGlyph } from "./icons";

const NONE: ReadonlySet<string> = new Set();

export type Marked = Pick<Agent, "id" | "status" | "status_changed_at" | "unseen" | "archived" | "archived_at">;

export const ThreadMark = memo(
  function ThreadMark({ hostId, agent, size }: { hostId: string | undefined; agent: Marked; size?: number }) {
    const key = threadKey(hostId ?? "", agent.id);
    const asks = useAsks(key);
    const standing = useStanding(hostId, agent);
    const status = useApp(() => (hostId ? statusNow(hostId, agent) : agent.status));
    const one = new Set([key]);
    const why = stateOf({ ...agent, status } as Agent, key, { decisions: asks ? one : NONE, waits: standing === "needs" ? one : NONE, now: Date.now() })?.why ?? "archived";
    return <TaskGlyph why={standing === "limit" ? "limit" : why === "decide" && asks === "prompt" ? "prompt" : why} status={status} size={size} />;
  },
  (a, b) =>
    a.hostId === b.hostId && a.size === b.size && a.agent.id === b.agent.id && a.agent.status === b.agent.status && a.agent.unseen === b.agent.unseen && a.agent.archived === b.agent.archived,
);

/** The same, for a header or a chip that has only the thread's id. */
export function MarkOf({ hostId, id, size }: { hostId: string; id: string; size?: number }) {
  const agent = useApp((s) => liveOf(s, hostId).world.agents[id]);
  const given = useApp((s) => s.given[hostId]);
  return agent ? <ThreadMark hostId={hostId} agent={asShown(agent, given)} size={size} /> : null;
}
