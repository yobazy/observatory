// Looks for the Antigravity CLI conversation ID of Gemini threads nebula has
// no session_id for (gemini_find.rs). Our SessionStart hook notes it on launch
// so sleeping threads wake in the same conversation and Read view opens right away.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { ulidMs } from "./codexSession";
import { isGeminiAgent } from "./gemini";
import { getState, setState } from "./store";
import type { Agent } from "./types";

const POLL_MS = 3_000;
const busy = new Set<string>();

async function lookGemini(a: Agent) {
  if (isPreview()) return;
  const s = getState();
  const cwd = s.worktrees[a.worktree_id]?.path;
  const since = ulidMs(a.id);
  if (!cwd || since === null) return;
  const machine = s.machineOf[a.id] ?? null;
  const taken = Object.values(s.agents)
    .filter((o) => o.id !== a.id && isGeminiAgent(o) && o.session_id && (s.machineOf[o.id] ?? null) === machine)
    .map((o) => o.session_id as string);
  const current = a.session_id;
  const session = await invoke<string | null>("gemini_session_for", { cwd, since, taken, agent: a.id, current }).catch(() => null);
  if (!session || session === current) return;
  if ((getState().agents[a.id]?.session_id ?? null) !== current) return;
  setState((st) => {
    const now = st.agents[a.id];
    return now ? { agents: { ...st.agents, [a.id]: { ...now, session_id: session } } } : {};
  });
}

/** Mount once (called from useCodexSessionWatch). */
export function useGeminiSessionWatch() {
  useEffect(() => {
    const scan = () => {
      for (const a of Object.values(getState().agents)) {
        if (!isGeminiAgent(a) || a.session_id || a.archived || busy.has(a.id)) continue;
        busy.add(a.id);
        void lookGemini(a).finally(() => busy.delete(a.id));
      }
    };
    scan();
    const t = setInterval(scan, POLL_MS);
    return () => clearInterval(t);
  }, []);
}
