import type { SessionRef } from "./types";

export type SessionMetric = { pid: number; session: SessionRef; prewarm?: { worktree: string; kind: string } | null };
type Reply = { req_id: number; snapshot: { sessions: SessionMetric[] } };
const pending = new Map<number, (rows: SessionMetric[] | null) => void>();

export function receivedMetrics(reply: Reply) {
  pending.get(reply.req_id)?.(reply.snapshot.sessions);
}

export function readMetrics(id: number, send: (variant: string, body: Record<string, unknown>) => Promise<void>) {
  return new Promise<SessionMetric[] | null>((resolve) => {
    const finish = (rows: SessionMetric[] | null) => {
      pending.delete(id);
      clearTimeout(timer);
      resolve(rows);
    };
    const timer = setTimeout(() => finish(null), 2500);
    pending.set(id, finish);
    send("GetMetrics", { req_id: id }).catch(() => finish(null));
  });
}
