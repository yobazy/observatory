import { useEffect, useState } from "react";
import { sidebarList } from "../nebula/hiddenProjects";
import { homeActivity } from "../nebula/homeActivity";
import { itemsHolding, itemsIn } from "../nebula/itemsNow";
import { openThread } from "../nebula/miniBoardBridge";
import { recentThreads } from "../nebula/recentThreads";
import { standingNow, useStandings } from "../nebula/standingNow";
import { relativeTime, statusLine, statusReason } from "../nebula/status";
import { projectAgents, projectOfWorktree, sortedProjects, useAppState } from "../nebula/store";
import { useThreadIndex } from "../nebula/threadIndex";
import type { Agent } from "../nebula/types";
import { siteItem } from "../nebula/workspaceItems";
import { askWorkspace, canLinkThread, useWorkspaces } from "../nebula/workspaceStore";
import { replyQuote } from "../nebula/replycard";
import { useTurn } from "./TurnStrip";
import { HomePreview, type PreviewChoice } from "./HomePreview";
import { useChats } from "./ChatsList";
import { Group } from "./Group";
import { RowMade } from "./RowMade";
import { RowProject, SideThreadRow } from "./SideThreadRow";
import { saysNow } from "./Workspace";

export function useHomeActivity(waiting: Set<string>) {
  const s = useAppState();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const projects = sidebarList(sortedProjects(s), s.prefs).shown;
  const chats = useChats();
  const visible = projects.flatMap((p) => projectAgents(s, p.id)).concat(chats);
  useStandings();
  const grouped = new Set(useWorkspaces().flatMap((w) => w.threads));
  const blocked = new Set([...waiting, ...visible.filter((a) => standingNow(a, now)).map((a) => a.id)]);
  const activity = homeActivity(itemsIn(s, visible), blocked, grouped, (a) => {
    const reason = statusReason(a);
    return reason === "error" || reason === "interrupted";
  }, now);
  const sel = s.selectedSession;
  const open = sel && "Agent" in sel ? s.agents[sel.Agent] : undefined;
  const ids = new Set(visible.map((a) => a.id));
  const recent = itemsHolding(s, [...(open ? [open] : []), ...recentThreads(s)].filter((a) => ids.has(a.id)))
    .filter(({ item }) => !item.threads.some((a) => activity.shown.has(a.id))).slice(0, 4);
  return { ...activity, recent };
}

// Read only the visible finished rows. The latest turn is bounded and
// useTurn does not poll once a thread is finished.
function Outcome({ agent, fallback }: { agent: Agent; fallback: string }) {
  const turn = useTurn(agent);
  const line = (turn?.said && replyQuote(turn.said, 240)) || fallback;
  return line ? <span className="home-outcome" title={line}>{line}</span> : null;
}

export function ActivityRows({ agents, preview }: { agents: Agent[]; preview?: PreviewChoice }) {
  const running = !!preview;
  const s = useAppState();
  const index = useThreadIndex();
  return (
    <Group id={running ? "home.running" : "home.finished"} items={agents} limit={3}>
      {(rows) => rows.map((a) => {
        const p = projectOfWorktree(s, a.worktree_id);
        const says = statusLine(a) || saysNow(index, a);
        const site = preview && !s.machineOf[a.id] ? siteItem(s.agentUrls[a.id]?.find((u) => u.live)?.url ?? "") : null;
        return (
          <div className="home-result" key={a.id}>
            <button type="button" data-agent={a.id} className="home-activity" onClick={() => openThread(a.id)}>
              {running ? <span className="home-pulse" role="img" aria-label="Running" /> : (
                <svg className="home-tick" width="14" height="14" viewBox="0 0 16 16" aria-label="Finished" role="img">
                  <path d="M2 8l4 4 8-9" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              <span className="home-activity-title">{a.name}</span>
              <span className="home-age">{relativeTime(a.status_changed_at)}</span>
              <span className="home-activity-sub">{p && <RowProject project={p} />}{running && says && <span title={says}>{says}</span>}</span>
              {!running && <Outcome key={a.status_changed_at} agent={a} fallback={says} />}
            </button>
            {preview && canLinkThread(p) && <button className="link-btn home-group" onClick={() => askWorkspace({ kind: "new", thread: a.id })}>Make workspace</button>}
            {preview && site?.kind === "site" && <HomePreview site={site} agent={a.id} choice={preview} />}
            {!running && <RowMade agent={a} compact />}
          </div>
        );
      })}
    </Group>
  );
}

export function HomeHistory({ activity }: { activity: ReturnType<typeof useHomeActivity> }) {
  return <>
    {activity.finished.length > 0 && (
      <section aria-labelledby="home-finished">
        <h3 id="home-finished">Recently finished <small>Last 7 days</small></h3>
        <ActivityRows agents={activity.finished} />
      </section>
    )}
    {activity.recent.length > 0 && (
      <section aria-labelledby="home-recent">
        <h3 id="home-recent">Last open</h3>
        {activity.recent.map(({ item, found }) =>
          <SideThreadRow key={item.key} agent={item.lead} item={item} onOpen={() => openThread(found[0].id)} />)}
      </section>
    )}
  </>;
}
