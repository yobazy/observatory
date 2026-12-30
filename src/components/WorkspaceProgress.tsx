// Only a visible plan asks for other conversations. Share concurrent reads,
// retain just the task words in memory, and let the open Reader win over
// any older background result. No per-thread polling or changes to prefs.
import { useEffect, useState, useSyncExternalStore } from "react";
import { getState, useAppState } from "../nebula/store";
import { transcriptOf } from "../nebula/decisions";
import { useWaitingNow } from "../nebula/laterStore";
import { decisionKey } from "../nebula/waiting";
import { isAway, useOuts } from "../nebula/answerSend";
import { goToThread } from "../nebula/workspaceStore";
import { canJoin, type Workspace } from "../nebula/workspaces";
import { listAge } from "../nebula/listAge";
import { progressIn, type ThreadPlan } from "../nebula/workspaceProgress";
import type { Plans } from "../nebula/readerTodos";
import type { Entry } from "../nebula/transcript";
import type { Agent } from "../nebula/types";
import { FluidAnswer } from "./FluidAnswer";
import "./workspaceProgress.css";

interface Summary {
  stamp: string;
  lists: ThreadPlan[];
  unavailable?: boolean;
}
const summaries = new Map<string, Summary>();
const listeners = new Set<() => void>();
let version = 0;
const readVersion = () => version;
function listen(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const key = (a: Agent) => JSON.stringify([a.id, a.session_id]);
const stamp = (a: Agent) => a.status + ":" + a.status_changed_at + (a.archived ? ":archived" : "");

function publish(id: string, next: Summary) {
  summaries.delete(id);
  summaries.set(id, next);
  if (summaries.size > 256) summaries.delete(summaries.keys().next().value!);
  version++;
  listeners.forEach((fn) => fn());
}

const readers = new Set<string>();
export function useReaderProgress(enabled: boolean, agent: Agent, entries: Entry[], plans: Plans) {
  const id = key(agent);
  const at = stamp(agent);
  useEffect(() => {
    if (!enabled || !entries.length) return;
    readers.add(id);
    publish(id, { stamp: at, lists: progressIn(entries, plans) });
    return () => { readers.delete(id); };
  }, [enabled, id, at, entries, plans]);
}

const reading = new Map<string, Promise<void>>();
async function refresh(a: Agent) {
  const id = key(a);
  const at = stamp(a);
  const prev = summaries.get(id);
  if (!a.session_id || readers.has(id)) return;
  const ticket = id + at;
  const underway = reading.get(ticket);
  if (underway) return underway;
  const job = transcriptOf(a).catch(() => null).then((t) => {
    const current = getState().agents[a.id];
    if (!current || current.archived !== a.archived || key(current) !== id || stamp(current) !== at ||
      readers.has(id) || summaries.get(id) !== prev) return;
    publish(id, t ? { stamp: at, lists: progressIn(t.entries) } :
      { stamp: at, lists: prev?.lists ?? [], unavailable: true });
  }).finally(() => reading.delete(ticket));
  reading.set(ticket, job);
  return job;
}

function useProgress(ws: Workspace) {
  const s = useAppState();
  const all = ws.threads.map((id) => s.agents[id]).filter((a) => a && canJoin(s, ws, a));
  const members = all.filter((a) => !a.archived);
  const signature = JSON.stringify(members.map((a) => [a.id, key(a), stamp(a)]));
  const [retry, again] = useState(0);
  useSyncExternalStore(listen, readVersion);
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const ids = (JSON.parse(signature) as string[][]).map(([id]) => id);
    // Read changed chats in sequence. Between changes, rotate through
    // running background chats, at most one transcript per interval.
    let cursor = 0;
    let cycle = 0;
    async function scan(first: boolean) {
      const turn = ++cycle;
      for (let i = 0; i < ids.length; i++) {
        if (stopped || document.hidden || turn !== cycle) return;
        const id = first ? ids[i] : ids[cursor++ % ids.length];
        const a = getState().agents[id];
        if (!a || a.archived || !a.session_id || readers.has(key(a))) continue;
        const had = summaries.get(key(a));
        if (first) {
          if (!had || had.unavailable || had.stamp !== stamp(a)) await refresh(a);
        } else if (a.status === "running") {
          await refresh(a);
          break;
        }
      }
      if (!stopped && turn === cycle && ids.some((id) => getState().agents[id]?.status === "running"))
        timer = window.setTimeout(() => void scan(false), 15000);
    }
    const wake = () => {
      clearTimeout(timer);
      if (!document.hidden) void scan(true);
    };
    queueMicrotask(wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [signature, retry]);
  return { members, gone: all.filter((a) => a.archived), retry: () => again((n) => n + 1) };
}

function TaskList({ list, age }: { list: ThreadPlan; age: string }) {
  const complete = list.tasks.filter((t) => t.status === "completed");
  const open = list.tasks.filter((t) => t.status !== "completed");
  return <div className="ws-auto-list">
    <div className="ws-auto-title">{list.title} · {complete.length} of {list.tasks.length} done</div>
    <small className="ws-auto-age">{age}</small>
    {open.map((t, i) => <div className="ws-auto-task" key={i} data-active={t.status === "in_progress"}>
      <span aria-hidden>{t.status === "in_progress" ? "◉" : "○"}</span>
      {t.status === "in_progress" && <span className="sr-only">In progress</span>}
      {t.content}
    </div>)}
    {complete.length > 0 && <details>
      <summary>Completed · {complete.length}</summary>
      {complete.map((t, i) => <div key={i} className="ws-auto-task"><span aria-hidden>✓</span>{t.content}</div>)}
    </details>}
  </div>;
}

/** The lists of threads you've archived, as they were left. Read when you
 *  open this, once each: they don't change any more. */
function FinalLists({ gone }: { gone: Agent[] }) {
  const [open, setOpen] = useState(false);
  const ids = gone.map(key).join();
  useEffect(() => {
    if (!open) return;
    let stopped = false;
    void (async () => {
      for (const a of gone) if (!stopped && summaries.get(key(a))?.stamp !== stamp(a)) await refresh(a);
    })();
    return () => { stopped = true; };
  }, [open, ids]);
  return <details onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary>Archived threads · {gone.length}</summary>
    {open && gone.map((a) => {
      const summary = summaries.get(key(a));
      const none = !a.session_id || summary?.unavailable ? "Its conversation can't be read" : !summary ? "Reading…" : !summary.lists.length ? "No list" : "";
      return <div key={key(a)} className="ws-auto-thread">
        <button type="button" className="link-btn" title="Read it. It's archived, so nothing can be sent" onClick={() => goToThread(a.id)}>{a.name} ↗</button>
        {none && <small> · {none}</small>}
        {summary?.lists.map((list, i) => <TaskList key={i + list.title} list={list} age={listAge(list.at, true)} />)}
      </div>;
    })}
  </details>;
}

export function WorkspaceProgress({ ws, current }: { ws: Workspace; current?: string }) {
  const { members, gone, retry } = useProgress(ws);
  const { now } = useWaitingNow();
  const [answer, expand] = useState("");
  useOuts();
  const questions = (now ?? []).filter((w) => members.some((a) => a.id === w.agent.id && a.session_id === w.agent.session_id)
    && !isAway(w.agent.id, decisionKey(w.agent.id, w)));
  const rows = members.map((a) => ({ a, summary: summaries.get(key(a)) }));
  const loading = rows.some(({a, summary}) => a.session_id && !summary);
  const unavailable = rows.some(({summary}) => summary?.unavailable);
  const active = rows.filter(({summary}) => summary?.lists.length);
  if (!questions.length && !loading && !unavailable && !active.length && !gone.length) return null;
  return <section className="ws-auto" aria-label="Live progress from workspace chats">
    {questions.length > 0 && <div className="ws-auto-asks">
      <strong>Needs you · {questions.length}</strong>
      {questions.map((w) => {
        const id = key(w.agent) + decisionKey(w.agent.id, w);
        const open = answer === id;
        return <div key={id}>
          <button type="button" className="ws-question" aria-expanded={open} onClick={() => expand(open ? "" : id)}>
            {w.agent.name} · {open ? "Collapse" : w.card?.asks[0]?.text || "Review the terminal prompt"}
          </button>
          {open && <FluidAnswer w={w} />}
        </div>;
      })}
    </div>}
    {active.map(({a, summary}) => <div key={key(a)} className="ws-auto-thread">
      {current === a.id ? <strong>{a.name}</strong> :
        <button type="button" className="link-btn" onClick={() => goToThread(a.id)}>{a.name} ↗</button>}
      {summary!.lists.map((list, i) => <TaskList key={i + list.title} list={list} age={listAge(list.at, false, !summary!.unavailable)} />)}
    </div>)}
    {gone.length > 0 && <FinalLists gone={gone} />}
    {loading && <small>Reading progress…</small>}
    {unavailable && <button type="button" className="link-btn" onClick={retry}>Retry unavailable chats</button>}
  </section>;
}
