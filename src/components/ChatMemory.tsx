import { useMemo, useState, useSyncExternalStore } from "react";
import { useBatches } from "../nebula/batch";
import { hitThread, jumpTo, sessionTitle, type ConvoFound } from "../nebula/convoSearch";
import { searchConvos } from "../nebula/convoIndex";
import { draftFor, filesFor, joinDraft, pathOf, restoreDraft, splitDraft } from "../nebula/drafts";
import { keptBook, onKept } from "../nebula/keptStore";
import { allLineage } from "../nebula/lineage";
import { handoff, memoryFilter, readCollection, reference, type MemoryItem } from "../nebula/memory";
import { setPaneMode } from "../nebula/pane";
import { readingAt } from "../nebula/readingPosition";
import { useResolved } from "../nebula/resolvedStore";
import { flash, setState, useAppState } from "../nebula/store";
import { useThreadIndex } from "../nebula/threadIndex";
import { selectAgent } from "./selectAgent";

const KEY = "observatory.memory.collection";
function saved() {
  try { return readCollection(localStorage.getItem(KEY)); } catch { return []; }
}

function useMemories() {
  const s = useAppState();
  const index = useThreadIndex();
  const book = useSyncExternalStore(onKept, keptBook);
  const batches = useBatches();
  const resolved = useResolved();
  const rows = useMemo(() => {
    const lineage = allLineage();
    const list: MemoryItem[] = [];
    const ids = new Set([...Object.keys(s.agents), ...Object.keys(index), ...Object.keys(book)]);
    for (const id of ids) {
      const a = s.agents[id];
      const past = index[id];
      const wt = a && s.worktrees[a.worktree_id];
      const project = s.projects[wt?.project_id ?? past?.projectId]?.name;
      const title = [project, a?.name || past?.title || "Saved thread"].filter(Boolean).join(" / ");
      const parent = lineage[id]?.parent;
      const pr = past?.pr;
      if (a || past) list.push({ kind: "Thread", title, agent: id, at: a?.status_changed_at || past.at,
        text: [parent && "From " + (s.agents[parent]?.name || index[parent]?.title || parent),
          past?.summary || a?.recent_prompts?.filter(p => !p.text.startsWith("[observatory]")).at(-1)?.text.slice(0, 240), wt?.branch || past?.branch,
          pr && "#" + pr.number + " " + pr.title, past?.tags.join(" ")].filter(Boolean).join(" · ") });
      for (const c of book[id] ?? []) list.push({ kind: "Passage", title, agent: id, text: [c.text, c.note].filter(Boolean).join("\n"),
        at: c.sourceAt ? c.sourceAt * 1000 : c.saved, query: c.text, clip: { entry: c.entry, fingerprint: c.fingerprint, sourceAt: c.sourceAt } });
    }
    for (const b of batches) for (const t of b.tasks) {
      const parent = b.tasks.find(x => x.id === t.policy?.after);
      const agent = t.agentId && s.agents[t.agentId];
      list.push({ kind: "Dispatch", title: t.text, agent: t.agentId, at: t.checkedAt || t.proof?.at || t.launchedAt || b.at,
        text: [agent && agent.name, t.observed?.model, t.planApproved && "Plan approved", parent && "After “" + parent.text + "”",
          t.done ? "Checked off" : t.state, t.proof && "Merged #" + t.proof.pr + " · " + t.proof.head,
          t.routeReason, t.checkIssue, t.note].filter(Boolean).join(" · ") });
    }
    return list;
  }, [index, s.agents, s.projects, s.worktrees, batches, book]);
  return rows.concat(resolved.map(r => ({ kind: "Decision", agent: r.id, title: r.name, text: [r.question, r.said].filter(Boolean).join("\n"), at: r.at })));
}

export function ChatMemory({ initial, files, agentId, insert, close }: {
  initial: string; files: string[]; agentId?: string; insert?: (words: string) => void; close: () => void;
}) {
  const state = useAppState();
  const rows = useMemories();
  const [query, type] = useState(initial);
  const [target, choose] = useState("");
  const [note, write] = useState("");
  const [collection, set] = useState(saved);
  const [collected, view] = useState(false);
  const [max, show] = useState(12);
  const [search, results] = useState<{ query: string; data?: ConvoFound; failed?: boolean }>();
  const filter = memoryFilter(query, Date.now());
  const hits = search?.query === filter.query ? search : undefined;
  const agents = Object.values(state.agents);
  const transcripts: MemoryItem[] = (hits?.data?.hits ?? []).map(h => {
    const a = hitThread(agents.filter(a => (state.machineOf[a.id] ?? null) === (h.machine ?? null)), h);
    return { kind: "Conversation", title: (a?.name ?? sessionTitle(h)) + " · " + h.role,
      agent: a?.id, text: h.before + h.matched + h.after, query: h.matched, at: h.at * 1000 };
  });
  const copies = new Set(collection.map(reference));
  const matches = collected ? collection : [...collection, ...[...transcripts, ...rows].filter(x => !copies.has(reference(x)))]
    .filter(filter.match).sort((a, b) => b.at - a.at);
  const destination = target ? state.agents[target] : undefined;
  function handOver() {
    if (!target) return add(collection);
    if (!destination || destination.archived || state.machineOf[target]) return;
    const draft = splitDraft(draftFor(target), filesFor(target));
    restoreDraft(target, joinDraft([draft.words, handoff(collection)].filter(Boolean).join("\n\n"), draft.files));
    close();
    setPaneMode("read");
    selectAgent(destination);
    setState({ view: "sessions" });
    flash("Added to " + destination.name + " · review before sending");
  }
  function store(next: MemoryItem[]) {
    try {
      if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
      else localStorage.removeItem(KEY);
      set(next);
      return true;
    } catch { flash("Couldn’t save this collection on this device."); return false; }
  }
  function toggle(item: MemoryItem) {
    const rest = collection.filter(x => reference(x) !== reference(item));
    return store(rest.length === collection.length ? [...rest, item] : rest);
  }
  const lookup = () => {
    const q = filter.query;
    results({ query: q });
    void searchConvos(q, {}).then(data => results(r => r?.query === q ? { query: q, data } : r),
      () => results(r => r?.query === q ? { query: q, failed: true } : r));
  };
  const add = (items: MemoryItem[]) => { insert?.(handoff(items)); close(); };
  return <>
    <div className="ct-row ct-search">
      <input type="search" aria-label="Find memories" placeholder="Try “checkout yesterday afternoon”" value={query}
        onChange={e => { type(e.target.value); view(false); show(12); }} />
      <button type="button" className="link-btn" aria-pressed={collected} onClick={() => view(!collected)}>
        {collected ? "Back to results" : "Collection · " + collection.length}</button>
    </div>
    {!collected && <div className="plan-examples">
      {["Passage", "Decision", "Dispatch", "Yesterday"].map(x =>
        <button key={x} type="button" onClick={() => type(query === x ? "" : x)}>{x}</button>)}
    </div>}
    {!collected && filter.query.length >= 2 && <div className="ct-row">
      <button type="button" className="link-btn" onClick={lookup}>Search conversations on connected machines</button>
      {hits && <span role="status">{hits.failed ? "Search failed" : !hits.data ? "Searching…" :
        hits.data.hits.length + " hits" + (hits.data.more || hits.data.timedOut || hits.data.stale ? " · partial" : "")}</span>}
    </div>}
    {collected && <>
      <p>Copies saved on this device until removed here. File paths only. Adding to a draft never sends it.</p>
      <textarea rows={2} placeholder="Add a note, code or screenshot path" aria-label="Add a note" value={note} onChange={e => write(e.target.value)} />
      <button type="button" className="link-btn" disabled={!note.trim()} onClick={() => {
          if (toggle({ kind: "Note", title: agentId && state.agents[agentId]?.name || "My note", text: note, agent: agentId, at: Date.now() })) write("");
        }}>Save note</button>
      {!!collection.length && <div className="ct-row ct-target">
        <select aria-label="Draft destination" value={target} onChange={e => choose(e.target.value)}>
          <option value="">Current draft</option>
          {agents.filter(a => a.id !== agentId && !a.archived && !state.machineOf[a.id] && a.role !== "orchestrator").map(a =>
            <option key={a.id} value={a.id}>{state.projects[state.worktrees[a.worktree_id]?.project_id]?.name} / {a.name}</option>)}
        </select>
        <button type="button" className="btn btn-sm" disabled={target ? !destination : !insert} onClick={handOver}>
          {target ? "Open draft" : "Add collection to draft"}</button>
      </div>}
      {files.map(file => <button type="button" className="link-btn ct-file" key={file} onClick={() =>
        toggle({ kind: "File", agent: agentId, title: "Attachment", text: pathOf(file), at: Date.now() })}>Keep path · {pathOf(file)}</button>)}
    </>}
    <div className="ct-results">
      {!matches.length && <p>{collected ? "Collect passages, decisions and files here." : "No matching records. Try fewer words or another date."}</p>}
      {matches.slice(0, max).map((item, i) => {
        const agent = item.agent ? state.agents[item.agent] : undefined;
        const picked = copies.has(reference(item));
        const bookmark = agent && readingAt(agent.id + ":" + agent.session_id);
        const open = () => {
          if (!agent) return;
          close();
          setPaneMode("read");
          if (item.query) jumpTo({ agentId: agent.id, query: item.query, at: item.at / 1000, exact: item.clip });
          selectAgent(agent);
          setState({ view: "sessions" });
        };
        return <article className="ct-record" key={i + "-" + item.at}>
          <small>{item.kind} · {new Date(item.at).toLocaleString()}{agent?.archived && " · archived"}</small>
          <strong>{item.title}</strong>
          {item.text && <div className="ct-excerpt">{item.text}</div>}
          <div className="ct-actions">
            {agent && <button type="button" className="link-btn" onClick={open}>
              {item.query ? "Go to reply" : bookmark || draftFor(agent.id) ? "Resume" : "Open thread"}</button>}
            <button type="button" className="link-btn" aria-pressed={picked} onClick={() => toggle(item)}>{picked ? "Remove copy" : "Collect"}</button>
            {insert && <button type="button" className="link-btn" onClick={() => add([item])}>Quote in draft</button>}
          </div>
        </article>;
      })}
      {matches.length > max && <button type="button" className="link-btn" onClick={() => show(max + 20)}>Show more</button>}
    </div>
  </>;
}
