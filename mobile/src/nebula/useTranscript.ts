// A thread's conversation, read again as it moves, the way the desktop's
// Reader does: from the last entry on (which can still gain results), merged
// into what's shown (transcript.ts, shared).
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { Agent } from "@shared/nebula/types";
import { merge, type Transcript } from "@shared/nebula/transcript";
import { conn } from "./client";
import { noteNewLog } from "./outbox";
import { useApp } from "./store";

const EVERY_MS = 2_500;

/** undefined while the first read is out; null when there's no log. */
export function useTranscript(hostId: string, agent: Agent | undefined): Transcript | null | undefined {
  const [got, setGot] = useState<Transcript | null | undefined>(undefined);
  const last = useRef<number | null>(null);
  const up = useApp((s) => s.live[hostId]?.socket === "up");
  const id = agent?.id;
  const session = agent?.session_id;
  // A new session (/clear, a resume) is a new log, read from its start.
  const had = useRef(session);
  useEffect(() => {
    last.current = null;
    setGot(undefined);
    if (id && had.current && session && had.current !== session) noteNewLog(hostId, id);
    had.current = session;
  }, [hostId, id, session]);
  useEffect(() => {
    if (!agent || !up) return;
    if (!session) return setGot(null);
    let live = true;
    const read = async () => {
      if (AppState.currentState !== "active") return;
      try {
        const from = last.current;
        const t = await conn(hostId).readTranscript(agent, from);
        if (!live) return;
        if (!t) return setGot((prev) => prev ?? null);
        setGot((prev) => {
          const entries = from === null || !prev ? t.entries : merge(prev.entries, t.entries, t.dropped);
          last.current = entries.length ? entries[entries.length - 1].n : null;
          // Nothing new: the same object, so an idle thread draws nothing.
          if (prev && prev.entries === entries && prev.dropped === t.dropped && prev.turnEndedAt === t.turnEndedAt) return prev;
          return { entries, dropped: t.dropped, turnEndedAt: t.turnEndedAt };
        });
      } catch {
        if (live) setGot((prev) => prev ?? null);
      }
    };
    void read();
    const timer = setInterval(read, EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
    // The agent object changes on every update; its id and status are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, id, session, up, agent?.status, agent?.status_changed_at]);
  return got;
}
