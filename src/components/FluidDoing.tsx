// The bubble under a working thread on Fluid's desk: the step it's on, read
// from the end of its log and kept up while the desk is in front of you.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../nebula/client";
import { nowDoing } from "../nebula/nowDoing";
import type { Transcript } from "../nebula/transcript";
import type { Agent } from "../nebula/types";
import { useStateWord } from "./StateWord";

/** As often as the open thread is read (useTranscript.ts). */
const POLL_MS = 2500;

const endOf = async (a: Agent): Promise<Transcript | null> =>
  isPreview()
    ? (await import("../nebula/mockReads")).mockRead(a.id, null)
    : invoke<Transcript | null>("thread_transcript", { session: a.session_id, from: null, kind: a.kind, last: 1 });

/** `inView`: scrolled to. Further down the board it keeps its last step, unread. */
export function FluidDoing({ agent, inView }: { agent: Agent; inView: boolean }) {
  return useStateWord(agent).kind === "working" ? <Bubble key={agent.session_id} agent={agent} inView={inView} /> : null;
}

/** Only its dots until the step is known, so the desk doesn't shift. */
function Bubble({ agent, inView }: { agent: Agent; inView: boolean }) {
  const [line, say] = useState<string | null>(null);
  const { session_id, status, status_changed_at } = agent;
  useEffect(() => {
    if (!session_id || !inView) return;
    let live = true;
    let reading = false;
    const read = async () => {
      if (reading || document.hidden) return;
      reading = true;
      try {
        const log = await endOf(agent);
        if (live) say(nowDoing(agent, log));
      } catch {
        // Out of reach: an old step would pass for the one it's on.
        if (live) say(null);
      } finally {
        reading = false;
      }
    };
    void read();
    const timer = setInterval(read, POLL_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [agent.id, session_id, status, status_changed_at, inView]);
  return (
    <span className="fluid-doing">
      <span className="fluid-doing-dots" aria-hidden="true"><i /><i /><i /></span>
      {line && <span className="fluid-doing-line" key={line}>{line}</span>}
    </span>
  );
}
