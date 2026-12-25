import { useState } from "react";
import { controlProcess, pausedRoot, useActivity } from "../nebula/activity";
import { flash, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";

/** Under a thread's band while Activity holds it paused, so a thread that
 *  doesn't move says why, and can go on from here. */
export function PausedStrip({ agent }: { agent: Agent }) {
  const machine = useAppState().machineOf[agent.id] ?? null;
  const { processes } = useActivity(machine);
  const [busy, setBusy] = useState(false);
  const root = pausedRoot(processes, agent.id);
  if (!root) return null;
  const resume = async () => {
    setBusy(true);
    await controlProcess(root, "resume", true, machine).catch((e) => flash(`Couldn't resume ${agent.name}: ${e}`));
    setBusy(false);
  };
  return (
    <div className="continue-strip" role="status">
      <span>Paused from Activity. It does nothing until you resume it.</span>
      <button className="btn btn-sm" disabled={busy} onClick={() => void resume()}>
        Resume
      </button>
    </div>
  );
}
