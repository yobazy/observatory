// Looks for the logs of Codex threads nebula has no session id for
// (codexSession.ts): the first rollout in the thread's checkout to start
// after it, that no other thread has, or the one its running Codex started
// when it's been opened again since (codex_find.rs). That machine notes it
// too, so the thread wakes in it (codex_launch.rs). The thread's
// checkout routes the look to the machine it runs on (remoteRoute.ts).
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getState, setState } from "./store";
import { mayHaveMoved, needsSession, sessionFound, ulidMs } from "./codexSession";
import { useGeminiSessionWatch } from "./geminiSessionWatch";
import type { Agent } from "./types";

const POLL_MS = 5_000;
/** Beats between looks at a thread that has an id already. */
const AGAIN = 3;
/** Agents with a look still out, so a slow one isn't stacked on. */
const busy = new Set<string>();

async function look(a: Agent) {
  const s = getState();
  const cwd = s.worktrees[a.worktree_id]?.path;
  const since = ulidMs(a.id);
  if (!cwd || since === null) return;
  const machine = s.machineOf[a.id] ?? null;
  const taken = Object.values(s.agents)
    .filter((o) => o.id !== a.id && o.kind === "codex" && o.session_id && (s.machineOf[o.id] ?? null) === machine)
    .map((o) => o.session_id as string);
  const current = a.session_id;
  const session = await invoke<string | null>("codex_session_for", { cwd, since, taken, agent: a.id, current }).catch(() => null);
  if (!session || session === current) return;
  // One the daemon gave meanwhile wins.
  if ((getState().agents[a.id]?.session_id ?? null) !== current) return;
  sessionFound(a.id, session);
  setState((st) => {
    const now = st.agents[a.id];
    return now ? { agents: { ...st.agents, [a.id]: { ...now, session_id: session } } } : {};
  });
}

/** Mount once. */
export function useCodexSessionWatch() {
  useGeminiSessionWatch();
  useEffect(() => {
    let beat = 0;
    const t = setInterval(() => {
      const again = ++beat % AGAIN === 0;
      for (const a of Object.values(getState().agents)) {
        if (!(needsSession(a) || (again && mayHaveMoved(a))) || busy.has(a.id)) continue;
        busy.add(a.id);
        void look(a).finally(() => busy.delete(a.id));
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, []);
}
