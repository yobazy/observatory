// Which process nebula started for each live session, for Activity to say
// whose a build or a browser is. Asked with GetMetrics, which answers with a
// Metrics event rather than an Ack, matched here by its req_id. Pure, so its
// tests run under Node.
import type { MetricsSnapshot, SessionMetrics } from "./types";

/** Long enough for a busy daemon, short enough that Activity's list doesn't wait on it. */
const WAIT_MS = 2_500;

const pending = new Map<number, (rows: SessionMetrics[] | null) => void>();

export function receivedMetrics(reply: { req_id: number; snapshot: MetricsSnapshot }) {
  pending.get(reply.req_id)?.(reply.snapshot.sessions);
}

/** The live sessions, or null when nebula is away or doesn't answer. */
export function readMetrics(id: number, send: (variant: string, body: Record<string, unknown>) => Promise<void>): Promise<SessionMetrics[] | null> {
  return new Promise((resolve) => {
    const finish = (rows: SessionMetrics[] | null) => {
      pending.delete(id);
      clearTimeout(timer);
      resolve(rows);
    };
    const timer = setTimeout(() => finish(null), WAIT_MS);
    pending.set(id, finish);
    send("GetMetrics", { req_id: id }).catch(() => finish(null));
  });
}
