import { useEffect, useState } from "react";
import { actions, priority, recap, repeats } from "../nebula/continuity";
import { isOpen } from "../nebula/ideaList";
import { openIdeas, useIdeas } from "../nebula/ideas";
import { sayToLead } from "../nebula/leadDeskActions";
import { openThread } from "../nebula/miniBoardBridge";
import { readTranscript } from "../nebula/moveThread";
import { isActive, toggleActive } from "../nebula/organize";
import { openAssistant, topLeadAgent } from "../nebula/quickEntryBridge";
import { relativeTime } from "../nebula/status";
import { flash, projectAgents, sortedProjects, useAppState } from "../nebula/store";
import { useThreadIndex } from "../nebula/threadIndex";
import type { Agent } from "../nebula/types";

function History({ agent, path }: { agent: Agent; path: string }) {
  const [lines, setLines] = useState<string[][]>();
  useEffect(() => {
    let current = true;
    void readTranscript(agent).then(t => {
      if (!current) return;
      const prompts = [...agent.recent_prompts].sort((a,b) => a.submitted_at - b.submitted_at);
      setLines(recap(t?.entries ?? [], prompts.map(p => p.text), path));
    });
    return () => { current = false; };
  }, [agent.id, agent.session_id, agent.status_changed_at, path]);
  if (!lines) return <>Reading history…</>;
  if (!lines.length) return <>No conversation available. Open the thread for context.</>;
  return <dl>{lines.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function Continuity() {
  const s = useAppState();
  const index = useThreadIndex();
  const ideas = useIdeas().filter(isOpen);
  const parked = ideas.filter(i => i.source?.kind === "parked").length;
  const duplicates = repeats(ideas.map(i => i.text));
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState("");
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const projects = sortedProjects(s).map(project => {
    const rows = projectAgents(s, project.id).map(agent => {
      const active = isActive(s, agent);
      return { agent, active, rank: priority(agent, active, now), project };
    }).sort((a,b) => a.rank - b.rank || b.agent.status_changed_at - a.agent.status_changed_at);
    return { project, rows };
  }).filter(p => p.rows.length);
  const all = projects.flatMap(p => p.rows).sort((a,b) => a.rank - b.rank);
  if (!all.length && !ideas.length) return null;
  const active = all.filter(r => r.active).length;
  const next = all.find(r => r.rank < 4);
  const count = (rank: number) => all.filter(r => r.rank === rank).length;
  const lead = topLeadAgent();
  async function brief() {
    if (!lead || busy) return;
    setBusy(true);
    try {
      const result = await sayToLead(lead, "Give me a read-only daily briefing across projects from your existing records. What changed, what needs me, what decisions still stand, and what stalled? Recommend up to three outcomes and a concrete next step for each. Flag missing context. Do not start or change anything.");
      if (result === "queued") flash("Briefing queued");
      openAssistant(lead.id);
    } catch (e) {
      flash("Couldn't request briefing: " + String(e));
    } finally {
      setBusy(false);
    }
  }
  return <details className="home-brief">
    <summary>Daily briefing · {projects.length} projects · {all.length} open threads</summary>
    <section className="continuity" aria-label="Daily briefing">
      <header>
        <strong>{new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}</strong>
        {lead && <button className="link-btn" disabled={busy} onClick={brief}>Ask top Lead for briefing</button>}
      </header>
      <p className="continuity-now">
        {count(0) > 0 && <span className="is-waiting"><b>{count(0)}</b> at a prompt</span>}
        {count(1) > 0 && <span className="is-unread"><b>{count(1)}</b> unread</span>}
        {count(5) > 0 && <span className="is-running"><b>{count(5)}</b> running</span>}
        {active > 0 && <span><b>{active}</b> active{active > 3 && ", consider focusing on three"}</span>}
        {!count(0) && !count(1) && !count(5) && <span>Nothing at a prompt, nothing running</span>}
      </p>
      {next && <button className={`continuity-next is-${actions[next.rank].toLowerCase()}`} onClick={() => openThread(next.agent.id)}>
        <b>{actions[next.rank]}</b>
        <span>{next.agent.name}</span>
        <small>{next.project.name}</small>
      </button>}
      <div className="continuity-more">
      <details>
        <summary>{projects.length} projects · {all.length} open threads{count(3) > 0 && " · " + count(3) + " quiet for a week"}</summary>
        {projects.map(({project, rows}) => <details key={project.id}>
          <summary>{project.name} ({rows.length}) · {actions[rows[0].rank]} · {rows[0].agent.name}</summary>
          {rows.map(({agent, rank, active}) => {
            const entry = index[agent.id];
            const summary = entry?.at === agent.status_changed_at && entry.summary;
            const showing = expanded === agent.id;
            return <article key={agent.id}>
              <header>
                <button className="link-btn" onClick={() => openThread(agent.id)}>{agent.name}</button>
                <span>{actions[rank]} · {relativeTime(agent.status_changed_at, now)}</span>
              </header>
              {summary && <p>{summary}</p>}
              <button className="btn btn-sm" aria-expanded={showing} onClick={() => setExpanded(showing ? "" : agent.id)}>History</button>{" "}
              <button className="btn btn-sm" aria-pressed={active} onClick={() => void toggleActive(agent)}>{active ? "Clear active" : "Mark active"}</button>
              {showing && <History key={agent.status_changed_at} agent={agent} path={s.worktrees[agent.worktree_id]?.path ?? ""} />}
            </article>;
          })}
        </details>)}
      </details>
      <button className="link-btn link-quiet" onClick={() => openIdeas()}>
        {ideas.length - parked} ideas{parked > 0 && " · " + parked + " parked"}{duplicates > 0 && " · " + duplicates + " possible repeats"}
      </button>
      </div>
    </section>
  </details>;
}
