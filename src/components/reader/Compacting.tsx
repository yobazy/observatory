// "Compacting the conversation…" at the foot of the thread while Claude Code
// compacts it: a `/compact`, or its own when the context is full. The log
// says nothing until it's done (then its recap lands, with the sizes), so
// the terminal says it: the end of its output is read when it has grown.
import { useEffect, useState } from "react";
import { isPreview, tailOutput } from "../../nebula/client";
import { compactingIn } from "../../nebula/contextGauge";
import type { Agent } from "../../nebula/types";

/** How often the terminal is looked at, and how much of its end is read. */
const LOOK_MS = 3_000;
const BYTES = 4_000;
/** The spinner redraws every second: this long with nothing new and it's gone. */
const STILL_MS = 10_000;

const decoder = new TextDecoder();

/** Whether the thread's terminal shows it compacting now. `known` is how
 *  many compactions the log has: one more landing ends it at once. */
export function useCompacting(agent: Agent, known: number): boolean {
  const [on, setOn] = useState(false);
  const live = agent.alive && agent.kind === "claude";
  useEffect(() => setOn(false), [known, agent.id]);
  useEffect(() => {
    if (!live) return setOn(false);
    let seq: number | null = null;
    let grew = Date.now();
    let busy = false;
    const look = async () => {
      if (busy) return;
      busy = true;
      try {
        // Only what's new since the last look: an idle terminal costs nothing.
        const tail = await tailOutput({ Agent: agent.id }, seq === null ? BYTES : 1, seq);
        const now = Date.now();
        if (tail && tail.end_seq !== seq) {
          const fresh = seq !== null;
          seq = tail.end_seq;
          grew = now;
          // Something new: read the end again, whole, to see what it says.
          const end = fresh ? await tailOutput({ Agent: agent.id }, BYTES, null) : tail;
          if (end) setOn(compactingIn(decoder.decode(end.data)));
        } else if (now - grew > STILL_MS) setOn(false);
      } finally {
        busy = false;
      }
    };
    void look();
    const t = window.setInterval(look, LOOK_MS);
    return () => window.clearInterval(t);
  }, [agent.id, live]);
  return on || previewCompacting(agent.id);
}

/** The browser preview has no terminal: its "compacting" thread (mockContext.ts) says so. */
function previewCompacting(id: string): boolean {
  try {
    return isPreview() && id === "a5" && localStorage.getItem("mock.reader") === "compacting";
  } catch {
    return false;
  }
}

/** The row, while it's compacting. */
export function Compacting({ agent, known }: { agent: Agent; known: number }) {
  if (!useCompacting(agent, known)) return null;
  return (
    <p className="rd-compacting" role="status">
      <span className="rd-compacting-dot" aria-hidden />
      Compacting the conversation…
    </p>
  );
}
