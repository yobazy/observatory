import { useEffect, useRef, useState } from "react";
import { laterChoices } from "../nebula/laterTimes";
import { putOff, useWaitingNow } from "../nebula/laterStore";
import { decisionKey, type Waiting } from "../nebula/waiting";
import { projectOfWorktree, threadAgents, useAppState } from "../nebula/store";
import { useThreadIndex } from "../nebula/threadIndex";
import { useBatches } from "../nebula/batch";
import { useWaits } from "../nebula/launchRoom";
import { holdOn, holds } from "../nebula/budgetHold";
import { useCards } from "../nebula/cards";
import { useOuts, isAway } from "../nebula/answerSend";
import type { Agent } from "../nebula/types";
import { FluidAnswer } from "./FluidAnswer";
import { StateWord } from "./StateWord";
import { FluidArt } from "./FluidArt";

export function useActivity(self: string) {
  const state = useAppState();
  const { now, off } = useWaitingNow();
  useOuts();
  const visible = (a: Agent) => !a.archived && a.id !== self && !!state.worktrees[a.worktree_id];
  const all = threadAgents(state).filter(visible);
  const later = new Set(off.map((w) => w.agent.id));
  const questions = (now ?? []).filter((w) => {
    const current = state.agents[w.agent.id];
    return current && visible(current) && current.session_id === w.agent.session_id && !isAway(current.id, decisionKey(current.id, w));
  });
  const asking = new Set(questions.map((w) => w.agent.id));
  const working: Agent[] = [], done: Agent[] = [];
  for (const a of all) {
    if (asking.has(a.id) || later.has(a.id)) continue;
    if (a.status === "running") working.push(a);
    else if (a.status === "finished" && a.unseen) done.push(a);
  }
  const latest = (a: Agent, b: Agent) => b.status_changed_at - a.status_changed_at;
  const tasks = useBatches().flatMap((b) => b.tasks.filter((t) => t.state === "pending"));
  return { loaded: now !== null, questions, working: working.sort(latest), done: done.sort(latest), tasks };
}
type Activity = ReturnType<typeof useActivity>;
const key = (w: Waiting) => decisionKey(w.agent.id, w);

// No polling per agent. A burst of finishes occupies one place. Never take
// focus, show a startup backlog as new, or open an answer on its own.
export function Arrivals({ self, activity, inspect, quiet }: {
  self: string; activity: Activity; inspect: (id: string) => void; quiet: boolean;
}) {
  const { questions, done } = activity;
  const [notice, show] = useState<{ id: string; label: string }>();
  const seen = useRef<Set<string> | null>(null);
  const open = useRef(self);
  useEffect(() => {
    const list = [
      ...questions.map((w) => ({ stamp: key(w), a: w.agent, action: "Needs you" })),
      ...done.map((a) => ({ stamp: a.id + "@" + a.status_changed_at, a, action: "Finished" })),
    ];
    const first = activity.loaded && seen.current && list.find((i) => !seen.current!.has(i.stamp) && i.a.id !== open.current);
    // The thread you just left is no news.
    open.current = self;
    if (activity.loaded) seen.current = new Set(list.map((i) => i.stamp));
    if (notice && (quiet || !list.some((i) => i.a.id === notice.id))) show(undefined);
    if (!quiet && first) show({ id: first.a.id, label: first.action + " · " + first.a.name });
  }, [self, questions, done, quiet, notice, activity.loaded]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => show(undefined), 6500);
    return () => clearTimeout(timer);
  }, [notice]);
  return notice && !quiet ? <button className="flow-arrival" aria-live="polite" onClick={() => inspect(notice.id)}>
    {notice.label}
  </button> : null;
}

function Capacity({ tasks }: { tasks: Activity["tasks"] }) {
  const s = useAppState();
  const waits = useWaits();
  const held = holds(s, useCards());
  return <>
    <h3>In queue · {tasks.length}</h3>
    {tasks.slice(0, 40).map((t) => <div className="flow-queued" key={t.id}>
      <strong>{t.text.slice(0, 100)}</strong>
      <small>{holdOn(t, held) ? "Held by budget" : waits.get(t.id)?.why ?? "Awaiting dispatch"}</small>
    </div>)}
  </>;
}

export function FluidActivity({ data, inspect, select, visit, quiet, mute }: {
  data: Activity; inspect: string; select: (id: string) => void; visit: (id: string) => void;
  quiet: boolean; mute: () => void;
}) {
  const s = useAppState();
  const index = useThreadIndex();
  const [q, search] = useState("");
  const [limit, more] = useState(16);
  const { questions, working, done, tasks } = data;
  const project = (a: Agent) => projectOfWorktree(s, a.worktree_id)?.name;
  const relevant = (a: Agent) => [a.name, project(a), a.kind, s.machineOf[a.id]].join(" ").toLowerCase().includes(q.trim().toLowerCase());
  const chosen = questions.find((w) => w.agent.id === inspect);
  function row(a: Agent, w?: Waiting) {
    const entry = index[a.id];
    const summary = w ? a.id !== inspect && w.card?.asks[0]?.text : (entry?.at === a.status_changed_at && entry.summary) || a.recent_prompts?.at(-1)?.text;
    return <div key={a.id} className="flow-update" data-selected={a.id === inspect}>
      <button onClick={() => w ? select(a.id === inspect ? "" : a.id) : visit(a.id)}>
        <FluidArt name={a.name} />
        <span><small>{project(a)} · {w ? "Needs you" : <StateWord agent={a} />} {s.machineOf[a.id]}</small>
          <b>{a.name}</b>{summary && <span>{summary}</span>}</span>
      </button>
      {w && a.id === inspect && <>
        <FluidAnswer key={key(w)} w={w} />
        <div className="flow-tools">
          <button onClick={() => visit(a.id)}>Read alongside</button>
          <button onClick={() => { putOff(key(w), laterChoices(new Date())[0].until, a.name); select(""); }}>In an hour</button>
        </div>
      </>}
    </div>;
  }
  const groups = [["Ready to review", done], ["In progress", working]] as const;
  const filtered = questions.filter((w) => relevant(w.agent) && chosen !== w);
  return <div className="flow-activity">
    <div className="flow-tools">
      <input type="search" placeholder="Filter work by project or thread" aria-label="Filter activity" value={q} onChange={(e) => search(e.target.value)} />
      <button aria-pressed={quiet} onClick={mute}>{quiet ? "Resume updates" : "Quiet updates"}</button>
    </div>
    {chosen && row(chosen.agent, chosen)}
    {!!filtered.length && <><h3>Needs you · {filtered.length}</h3>{filtered.slice(0, limit).map((w) => row(w.agent, w))}</>}
    {groups.map(([label, all]) => {
      const list = all.filter(relevant);
      return list.length > 0 && <div key={label}><h3>{label} · {list.length}</h3>{list.slice(0, limit).map((a) => row(a))}</div>;
    })}
    {Math.max(working.length, done.length, questions.length) > limit &&
      <button onClick={() => more(limit + 24)}>Show more</button>}
    {tasks.length > 0 && <Capacity tasks={tasks} />}
    {!data.loaded && <p>Checking for questions…</p>}
    {data.loaded && !tasks.length && !questions.length && !working.length && !done.length && <p>No other work needs attention.</p>}
  </div>;
}
