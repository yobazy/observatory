// Holds a Claude or Codex thread as finished while its CLI sits at its input
// box after a turn that ended without telling nebula (stall.ts), the way
// limits.ts holds Codex and Cursor at a usage limit. It lets go when the
// screen gets busy again or the daemon reports a status of its own.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { noteScreen } from "./askHold";
import { statusChanged, tailOutput } from "./client";
import { getState, setState } from "./store";
import { readScreen } from "./screen";
import { screenIdle, stalled, worthReading } from "./stall";
import type { Transcript } from "./transcript";
import type { Agent, AgentKind } from "./types";

/** The harnesses whose logs say when a turn ended. */
const KINDS = new Set<AgentKind>(["claude", "codex"]);

const POLL_MS = 4_000;
/** Per agent: the output ring position last read and its status then, and
 *  since when it has sat at an idle prompt (null while busy). */
const seen = new Map<string, { seq: number; status: string; idleSince: number | null }>();
/** Per agent, the status and ring position its log was last read at, and how
 *  long it had been still: it's read again only once one of them moves. */
const logRead = new Map<string, string>();
/** Agents with a read still out, so a slow one isn't stacked on. */
const busy = new Set<string>();

function release(a: Agent) {
  if (!getState().stalls[a.id]) return;
  // Only from the finished it was held at: a prompt that came up since
  // (waitWatch.ts) stays up.
  const now = getState().agents[a.id];
  const back = now?.status === "finished" ? now : null;
  setState((s) => {
    const stalls = { ...s.stalls };
    delete stalls[a.id];
    return back ? { stalls, agents: { ...s.agents, [a.id]: { ...back, status: "running" } } } : { stalls };
  });
  if (back) statusChanged({ ...back, status: "running" }, "finished");
}

async function check(a: Agent) {
  const tail = await tailOutput({ Agent: a.id }, 1, null);
  if (!tail) return;
  let s = seen.get(a.id);
  // A question up as its status moves hasn't been looked at as that.
  if (s?.seq !== tail.end_seq || s.status !== a.status) {
    const lines = await readScreen(a);
    if (!lines) return;
    const idle = screenIdle(lines);
    // Nothing new on it: it has sat there since it did.
    const since = s?.seq === tail.end_seq ? s.idleSince : null;
    s = { seq: tail.end_seq, status: a.status, idleSince: idle ? (since ?? Date.now()) : null };
    seen.set(a.id, s);
    if (await noteScreen(a, lines)) seen.delete(a.id);
    if (!idle) return release(a);
  }
  const now = getState().agents[a.id];
  if (!now || getState().stalls[a.id] || now.status !== "running" || !now.session_id) return;
  const still = worthReading(now, s.idleSince);
  if (!still) return;
  const key = `${now.status_changed_at}:${tail.end_seq}:${still}`;
  if (logRead.get(a.id) === key) return;
  logRead.set(a.id, key);
  const log = await invoke<Transcript | null>("thread_transcript", { session: now.session_id, from: null, kind: now.kind }).catch(
    () => null,
  );
  // Re-read after the awaits: the daemon may have moved it on meanwhile.
  const latest = getState().agents[a.id];
  if (!latest || seen.get(a.id)?.seq !== tail.end_seq || !stalled(latest, s.idleSince, log)) return;
  const next: Agent = { ...latest, status: "finished" };
  setState((st) => ({
    stalls: { ...st.stalls, [a.id]: { since: latest.status_changed_at, seenAt: Date.now() } },
    agents: { ...st.agents, [a.id]: next },
  }));
  statusChanged(next, "running");
}

/** Mount once: reads the screens of Claude and Codex agents the daemon has running,
 *  of those held as stopped or as asking you something (askHold.ts), and of
 *  Claude's it has finished, which may be asking all the same. */
export function useStallWatch() {
  useEffect(() => {
    const t = setInterval(() => {
      const s = getState();
      const watched = Object.values(s.agents).filter(
        (a) => KINDS.has(a.kind) && a.alive && !a.archived && (a.status === "running" || (a.kind === "claude" && a.status === "finished") || s.stalls[a.id] || s.asks[a.id]),
      );
      for (const id of seen.keys())
        if (!watched.some((a) => a.id === id)) {
          seen.delete(id);
          logRead.delete(id);
        }
      for (const a of watched) {
        if (busy.has(a.id)) continue;
        busy.add(a.id);
        void check(a).finally(() => busy.delete(a.id));
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, []);
}
