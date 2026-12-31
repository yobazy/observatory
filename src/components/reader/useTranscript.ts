// The thread's conversation, read again as it moves, and where those reads
// are: still reading, read, no log to read, or failing (readerView.ts).
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../../nebula/client";
import { transcriptKind } from "../../nebula/gemini";
import { useStandIn } from "../../nebula/pane";
import { merge, type Transcript } from "../../nebula/transcript";
import { keepMeter } from "../../nebula/contextGauge";
import { waitingFrom } from "../../nebula/subagents";
import { noteMadeFrom } from "../../nebula/madeStore";
import { noteDoing, readingLog } from "../../nebula/viewOfferStore";
import { LOADING_CUE_MS, NOTHING_SAID, readError, readerView, type ReaderView } from "../../nebula/readerView";
import type { Agent } from "../../nebula/types";

/** How often the thread is read again. */
const POLL_MS = 2500;
/** A Retry you pressed says so at least this long, so it's seen. */
const RETRY_SHOWN_MS = 400;

export interface TranscriptRead {
  t: Transcript | null;
  view: ReaderView;
  /** Read again now. */
  retry: () => void;
  /** A Retry you pressed is under way. */
  retrying: boolean;
}

interface Reads {
  session: string | null;
  got: Transcript | null;
  missing: boolean;
  error: string | null;
}

const NONE = (session: string | null): Reads => ({ session, got: null, missing: false, error: null });

/** The thread's conversation, as the project chat reads it. */
export function useTranscript(agent: Agent): Transcript | null {
  return useTranscriptRead(agent).t;
}

/** The thread's conversation and where its reads are, as the Read view
 *  shows them. A stand-in (a replayed moment, pane.ts) is read already. */
export function useTranscriptRead(agent: Agent): TranscriptRead {
  const standIn = useStandIn(agent.id);
  const session = agent.session_id;
  const [reads, setReads] = useState<Reads>(() => NONE(session));
  // Another session starts over: nothing of the last one's carries across.
  const now = reads.session === session ? reads : NONE(session);
  // Where the next read starts: the last entry, which can still gain results.
  const last = useRef<{ session: string | null; from: number | null }>({ session, from: null });
  const [cue, setCue] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const readNow = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!session) return;
    let live = true;
    if (last.current.session !== session) last.current = { session, from: null };
    const read = async () => {
      const from = last.current.from;
      let t: Transcript | null;
      try {
        t = isPreview()
          ? (await import("../../nebula/mockReads")).mockRead(agent.id, from)
          : await invoke<Transcript | null>("thread_transcript", { session, from, kind: transcriptKind(agent) });
      } catch (e) {
        if (live) setReads((r) => ({ ...(r.session === session ? r : NONE(session)), error: readError(e) }));
        return;
      }
      if (!live) return;
      setReads((r) => {
        const was = r.session === session ? r : NONE(session);
        if (!t) return was.missing && !was.error ? was : { ...was, missing: true, error: null };
        const prev = was.got;
        // Unchanged entries keep their objects, and nothing new keeps all
        // of it as it was (merge), so only rows that changed draw again.
        const entries = prev ? merge(prev.entries, t.entries, t.dropped) : t.entries;
        // From the last entry, which can still gain results, or from a
        // subagent still out in the background, whose end lands further up.
        const end = entries.length ? entries[entries.length - 1].n : null;
        const waiting = waitingFrom(entries);
        last.current = { session, from: end === null || waiting === null ? end : Math.min(end, waiting) };
        // The gauge, compactions, limit and servers keep their objects too while unchanged.
        const meter = keepMeter(prev, t);
        const same =
          prev &&
          entries === prev.entries &&
          t.dropped === prev.dropped &&
          (t.turnEndedAt ?? null) === (prev.turnEndedAt ?? null) &&
          meter.context === prev.context &&
          meter.compactions === prev.compactions &&
          meter.limit === prev.limit &&
          meter.mcp === prev.mcp;
        if (same && !was.missing && !was.error) return was;
        return { session, got: same ? prev : { entries, dropped: t.dropped, turnEndedAt: t.turnEndedAt, ...meter }, missing: false, error: null };
      });
    };
    readNow.current = read;
    void read();
    // Keep reading whatever the status says: a turn's last reply can reach
    // the log after the thread shows finished, and nothing else fetches it.
    // A read that failed is tried again on the same beat.
    const timer = window.setInterval(read, POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [session, agent.id, agent.kind, agent.status, agent.status_changed_at]);

  // The files its replies name, for ⌘K's Made (madeStore.ts).
  const entries = now.got?.entries;
  useEffect(() => {
    if (entries) noteMadeFrom(agent, entries);
  }, [entries, agent.id]);

  // What its turn is on, for the band's offer (ViewOffer.tsx).
  useEffect(() => readingLog(agent.id), [agent.id]);
  const said = standIn?.entries ?? entries;
  useEffect(() => {
    if (said) noteDoing(agent.id, said);
  }, [said, agent.id]);

  // Fast reads paint nothing; a slow one says it's reading after a moment.
  const waiting = !!session && !now.got && !now.missing && !now.error;
  useEffect(() => {
    setCue(false);
    if (!waiting) return;
    const t = window.setTimeout(() => setCue(true), LOADING_CUE_MS);
    return () => window.clearTimeout(t);
  }, [waiting, session]);

  const retry = useCallback(() => {
    setRetrying(true);
    const shown = new Promise((r) => window.setTimeout(r, RETRY_SHOWN_MS));
    void Promise.all([readNow.current(), shown]).finally(() => setRetrying(false));
  }, []);

  if (standIn) return { t: standIn, view: standIn.entries.length ? { kind: "ready", note: null } : { kind: "empty", line: NOTHING_SAID }, retry, retrying: false };
  const view = readerView({
    session: !!session,
    entries: now.got ? now.got.entries.length : null,
    missing: now.missing,
    error: now.error,
    waited: cue ? LOADING_CUE_MS : 0,
    // A live thread's new session (just started, /clear, resumed) has no log
    // until its first message; one asleep that ran had a log, and lost it.
    ran: !agent.alive && (agent.status !== "fresh" || agent.recent_prompts.length > 0),
  });
  return { t: now.got, view, retry, retrying };
}
