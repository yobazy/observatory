// A thread's conversation, read again as it moves, the way the desktop's
// Reader does: from the last entry on (which can still gain results), merged
// into what's shown (transcript.ts, shared).
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { Agent } from "@shared/nebula/types";
import { merge, type Transcript } from "@shared/nebula/transcript";
import { conn, errText } from "./client";
import { noteNewLog } from "./outbox";
import { useApp } from "./store";

const EVERY_MS = 2_500;
/** How long its first read may take before it's said to be slow. */
const SLOW_MS = 10_000;

/** undefined while the first read is out; null when there's no log. */
export const useTranscript = (hostId: string, agent: Agent | undefined): Transcript | null | undefined => useTranscriptRead(hostId, agent).transcript;

/** The same, and why there's none yet when it can't be read (`error`, said
 *  from the second try on: the first is often a link just coming up). It
 *  keeps trying; `again` tries now. */
export function useTranscriptRead(hostId: string, agent: Agent | undefined): { transcript: Transcript | null | undefined; error: string | null; again(): void } {
  const [error, setError] = useState<string | null>(null);
  const [asked, ask] = useState(0);
  const failed = useRef(0);
  const [got, setGot] = useState<Transcript | null | undefined>(undefined);
  const last = useRef<number | null>(null);
  const up = useApp((s) => s.live[hostId]?.socket === "up");
  const id = agent?.id;
  const session = agent?.session_id;
  // A new session (/clear, a resume) is a new log, read from its start.
  const had = useRef(session);
  useEffect(() => {
    last.current = null;
    failed.current = 0;
    setError(null);
    setGot(undefined);
    if (id && had.current && session && had.current !== session) noteNewLog(hostId, id);
    had.current = session;
  }, [hostId, id, session]);
  useEffect(() => {
    if (!agent || !up) return;
    if (!session) return setGot(null);
    let live = true;
    // A read that's never answered, nor refused: say so, and go on trying.
    const slow = setTimeout(() => live && last.current === null && setError((was) => was ?? "It hasn't answered yet. This keeps trying."), SLOW_MS);
    const read = async () => {
      if (AppState.currentState !== "active") return;
      try {
        const from = last.current;
        const t = await conn(hostId).readTranscript(agent, from);
        if (!live) return;
        clearTimeout(slow);
        failed.current = 0;
        setError(null);
        if (!t) return setGot((prev) => prev ?? null);
        setGot((prev) => {
          const entries = from === null || !prev ? t.entries : merge(prev.entries, t.entries, t.dropped);
          last.current = entries.length ? entries[entries.length - 1].n : null;
          // Nothing new: the same object, so an idle thread draws nothing.
          if (prev && prev.entries === entries && prev.dropped === t.dropped && prev.turnEndedAt === t.turnEndedAt) return prev;
          return { entries, dropped: t.dropped, turnEndedAt: t.turnEndedAt };
        });
      } catch (e) {
        if (live && ++failed.current > 1) setError(errText(e));
      }
    };
    void read();
    const timer = setInterval(read, EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
      clearTimeout(slow);
    };
    // The agent object changes on every update; its id and status are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, id, session, up, asked, agent?.status, agent?.status_changed_at]);
  const again = useCallback(() => ask((n) => n + 1), []);
  return { transcript: got, error, again };
}
