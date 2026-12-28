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
import { same } from "@/lib/same";

const EVERY_MS = 2_500;
/** How long its first read may take before it's said to be slow. */
const SLOW_MS = 10_000;

/** The last few conversations read, so one opened again is there at once and
 *  only what's new is read. Oldest first. */
const KEPT = 10;
const kept = new Map<string, Transcript>();
function keepRead(at: string, t: Transcript) {
  kept.delete(at);
  kept.set(at, t);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
}
export const forgetReads = () => kept.clear();
const lastOf = (t: Transcript | undefined): number | null => t?.entries.at(-1)?.n ?? null;

const ahead = new Map<string, Promise<void>>();
/** Read as a finger lands on its row, so it's there as its screen slides in. */
export function readAhead(hostId: string, agent: Agent) {
  const at = `${hostId}/${agent.id}/${agent.session_id}`;
  if (!agent.session_id || kept.has(at) || ahead.has(at)) return;
  ahead.set(
    at,
    conn(hostId)
      .readTranscript(agent, null)
      .then((t) => void (t && !kept.has(at) && keepRead(at, t)))
      .catch(() => {})
      .finally(() => ahead.delete(at)),
  );
}

/** undefined while the first read is out; null when there's no log. */
export const useTranscript = (hostId: string, agent: Agent | undefined): Transcript | null | undefined => useTranscriptRead(hostId, agent).transcript;

/** The same, and why there's none yet when it can't be read (`error`, said
 *  from the second try on: the first is often a link just coming up). It
 *  keeps trying; `again` tries now. */
export function useTranscriptRead(hostId: string, agent: Agent | undefined): { transcript: Transcript | null | undefined; error: string | null; again(): void } {
  const [error, setError] = useState<string | null>(null);
  const [asked, ask] = useState(0);
  const failed = useRef(0);
  const up = useApp((s) => s.live[hostId]?.socket === "up");
  const id = agent?.id;
  const session = agent?.session_id;
  const at = `${hostId}/${id}/${session}`;
  const [got, setGot] = useState<Transcript | null | undefined>(() => kept.get(at));
  const last = useRef<number | null>(lastOf(got ?? undefined));
  // A new session (/clear, a resume) is a new log, read from its start.
  const had = useRef(session);
  useEffect(() => {
    last.current = lastOf(kept.get(at));
    failed.current = 0;
    setError(null);
    setGot(kept.get(at));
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
        // The one its row's press sent out (readAhead) is on its way: that's it.
        if (last.current === null && ahead.has(at)) {
          await ahead.get(at);
          if (!live) return;
          const t = kept.get(at);
          if (t) {
            clearTimeout(slow);
            last.current = lastOf(t);
            return setGot(t);
          }
        }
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
          const now = { ...t, entries };
          const next = prev && prev.entries === entries && same(prev, now) ? prev : now;
          keepRead(at, next);
          return next;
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
