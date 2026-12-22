// Telling the assistant what this Mac has (S158): its serve sees only its own
// machine, so this app sends it the Mac's projects and threads, as the phone
// does while it's open (mobile/src/nebula/assistant.ts, the same words), for
// its context file. When they change, at most once a minute, after a
// reconnect and every ten minutes (tellAssistant.ts).
import { useEffect, useMemo, useRef } from "react";
import { askedOf, contextMachines } from "./assistant.ts";
import { assistantNow } from "./assistantHere";
import { isPreview } from "./client";
import { useWaiting } from "./decisions";
import { useLimitedThreads } from "./healthLoad";
import { invokeOn } from "./hubs";
import { localDay } from "./ideaList";
import { threadKey } from "./projectThreads.ts";
import { leadThreads, useAppState } from "./store";
import { tasksAcross, upNext } from "./taskStates.ts";
import { keepTelling, lostTouch, nothingTold } from "./tellAssistant.ts";

/** This machine among hosts; the assistant's own is never it here. */
const HERE = "here";

export function useTellAssistant() {
  const s = useAppState();
  const { agents, worktrees, projects, machineOf, prefs, loaded } = s;
  const machine = assistantNow(s)?.machine ?? null;
  const waiting = useWaiting();
  const limited = useLimitedThreads();
  const sent = useRef(nothingTold());

  const note = useMemo(() => {
    // Until Decisions has been read, what waits on you would be told as done.
    if (!machine || !loaded || !waiting || isPreview()) return null;
    const mine = <T,>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).filter(([id]) => !machineOf[id]));
    const world = { agents: mine(agents), worktrees: mine(worktrees), projects: mine(projects) };
    const name = prefs.machineName?.trim() || "Mac";
    const now = Date.now();
    const tasks = tasksAcross({
      machines: [{ hostId: HERE, name, world }],
      decisions: waiting.map((w) => threadKey(HERE, w.agent.id)),
      limited: new Set(limited.map((id) => threadKey(HERE, id))),
      hide: new Set([...leadThreads({ prefs, agents, worktrees, projects, machineOf })].map((id) => threadKey(HERE, id))),
      now,
    });
    const best = upNext([{ hostId: HERE, name, world, ideas: prefs.ideas, projectReach: prefs.projectReach }], localDay(new Date(now)), 1)[0];
    const top = best ? { text: best.idea.text, project: best.project?.name ?? null, score: best.score.score } : null;
    const asks = new Map(waiting.map((w) => [threadKey(HERE, w.agent.id), askedOf(w)]));
    return contextMachines([{ hostId: HERE, name, world }], tasks, machine, now, asks).map((m) => ({ ...m, seenAt: 0, top }));
  }, [machine, loaded, waiting, limited, agents, worktrees, projects, machineOf, prefs]);

  useEffect(() => {
    if (!machine) return lostTouch(sent.current);
    if (!note) return;
    return keepTelling(sent.current, JSON.stringify([machine, note]), (at) => invokeOn(machine, "assistant_note_machines", { machines: note.map((m) => ({ ...m, seenAt: at })) }));
  }, [machine, note]);
}
