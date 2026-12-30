// Home's way into your work by place: the workspaces you were in last, each
// with what's next and how its threads stand, and every project with its
// workspaces and the threads in none (workspaces.ts). Chatting and starting a
// task need neither.
import { useState } from "react";
import { isHidden, sidebarList } from "../nebula/hiddenProjects";
import { itemsHolding, itemsIn } from "../nebula/itemsNow";
import { standingNow, useStandings } from "../nebula/standingNow";
import { relativeTime } from "../nebula/status";
import { onMachine } from "../nebula/remote";
import { machineFilterOf, projectAgents, sortedProjects, useAppState, type State } from "../nebula/store";
import { useThreadIndex } from "../nebula/threadIndex";
import type { Agent, Project } from "../nebula/types";
import { byRecent, progress, projectOf, resumesAt, stepDone, usedAt, workspaceOf, type Workspace } from "../nebula/workspaces";
import { askWorkspace, changeWorkspaces, goToThread, heldAs, openWorkspace, resumeWorkspace, useOpened, useWorkspaces } from "../nebula/workspaceStore";
import { Fold } from "./Fold";
import { Group } from "./Group";
import { NextStep, useProjectWorkspaces } from "./ProjectWorkspaces";
import { ProjectIcon } from "./ProjectIcon";
import { RowProject, SideThreadRow } from "./SideThreadRow";
import { showInList } from "./showInList";
import { folderName, saysNow } from "./Workspace";
import { siteItem } from "../nebula/workspaceItems";
import { ActivityRows } from "./HomeActivity";
import { HomePreview, type PreviewChoice } from "./HomePreview";
import { WorkspaceGlyph } from "./WorkspaceBar";
import "./workspaces.css";
import "./homeWorkspaces.css";

const RECENT = 4;
const PROJECTS = 5;
const LOOSE = 5;

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** How a workspace's threads stand, in words; what needs you first. */
function standing(threads: Agent[]): { text: string; tone: string }[] {
  const of = (is: (a: Agent) => boolean) => threads.filter(is).length;
  return [
    { n: of((a) => standingNow(a) === "needs"), word: (n: number) => `${n} ${n === 1 ? "needs" : "need"} you`, tone: "waiting" },
    { n: of((a) => standingNow(a) === "limit"), word: (n: number) => `${n} at limit`, tone: "waiting" },
    { n: of((a) => !standingNow(a) && a.unseen && (a.status === "finished" || a.status === "terminated")), word: (n: number) => `${n} unread`, tone: "unread" },
    { n: of((a) => a.status === "running" && !standingNow(a)), word: (n: number) => `${n} running`, tone: "running" },
  ].flatMap(({ n, word, tone }) => (n ? [{ text: word(n), tone }] : []));
}

/** Its threads that are here and not put away, with the reviews of them. */
const liveIn = (s: State, w: Workspace): Agent[] =>
  itemsHolding(s, w.threads.map((t) => s.agents[t]).filter((a): a is Agent => !!a && !a.archived)).flatMap(({ item }) => item.threads);

export function RecentWorkspaces({ running = [] }: { running?: Agent[] }) {
  const state = useAppState();
  const opened = useOpened();
  const filter = machineFilterOf(state);
  useStandings();
  const [preview, setPreview] = useState<string>();
  const choice = { selected: preview, choose: setPreview };
  const list = byRecent(useWorkspaces().filter((w) => onMachine(filter, w.machine) && !isHidden(state.prefs, w.repo)), opened);
  const moving: Workspace[] = [], rest: Workspace[] = [];
  for (const ws of list) {
    const busy = liveIn(state, ws).some((a) => a.status === "running" && !standingNow(a));
    (busy ? moving : rest).push(ws);
  }
  if (!list.length && !running.length && !sortedProjects(state).length) return null;
  const motion = moving.length + running.length > 0;
  const cards = (id: string, items: Workspace[]) => (
    <div className="ws-cards">
      <Group id={id} items={items} limit={RECENT}>
        {(shown) => shown.map((w) => (
          <Card key={w.id} ws={w} at={usedAt(w, opened)} last={opened[w.id]?.thread} choice={choice} />
        ))}
      </Group>
    </div>
  );
  const make = <button type="button" className="link-btn" onClick={() => askWorkspace({ kind: "new" })}>New workspace</button>;
  return (
    <div className={`home-motion${!list.length ? " no-groups" : ""}`}>
      {motion && (
        <section aria-labelledby="home-moving">
          <h3 id="home-moving">In motion {!rest.length && list.length > 0 && make}</h3>
          {moving.length > 0 && cards("home.moving", moving)}
          {running.length > 0 && <ActivityRows agents={running} preview={choice} />}
        </section>
      )}
      {(rest.length > 0 || !list.length) && (
        <section aria-labelledby="home-workspaces">
          <h3 id="home-workspaces">Workspaces {make}</h3>
          {list.length ? cards("home.workspaces", rest) :
            <p className="ws-none">Keep threads that go together in one place, with a plan beside them.</p>}
        </section>
      )}
    </div>
  );
}

function Card({ ws, at, last, choice }: {
  ws: Workspace; at: number; last?: string; choice: PreviewChoice;
}) {
  const state = useAppState();
  const index = useThreadIndex();
  const [expanded, setExpanded] = useState(false);
  const project = projectOf(state, ws);
  const { done, all } = progress(ws.plan);
  const agent = resumesAt(state, ws, last);
  const live = liveIn(state, ws);
  const working = live.find((a) => a.status === "running" && !standingNow(a));
  const current = working ?? agent;
  const says = current && saysNow(index, current);
  const saved = ws.items?.find((i) => i.kind === "site");
  const server = live.flatMap((a) => state.agentUrls[a.id] ?? []).find((url) => url.live);
  const site = saved ?? (ws.machine ? null : siteItem(server?.url ?? ""));
  return (
    <article className="ws-tile" aria-label={ws.name}>
      <button type="button" className={`ws-tile-open${all ? " with-plan" : ""}`} onClick={() => resumeWorkspace(ws.id)} title={agent ? `Back to ${agent.name}, with the plan beside it` : "Open the workspace"}>
        <span className="ws-tile-line">
          {project ? <RowProject project={project} /> : <span>{folderName(ws)}</span>}
          {ws.machine && <span className="machine-tag">{ws.machine}</span>}
          <span className="ws-tile-age">{relativeTime(at)}</span>
        </span>
        <span className="ws-tile-name">{ws.name}</span>
        {all > 0 && done === all ? <span className="ws-next">Plan complete</span> : <NextStep ws={ws} />}
        {all > 0 && <PlanMeter done={done} all={all} />}
        {!all && says && <span className="ws-next">{says}</span>}
      </button>
      <div className="ws-tile-more">
        <button className="link-btn" aria-label={`${expanded ? "Hide" : "Show"} steps and threads in ${ws.name}`} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <span className="group-chev" aria-hidden>▸</span>{expanded ? "Show less" : all ? "Steps & threads" : count(ws.threads.length, "thread")}
        </button>
        {standing(live).map((s) => <span key={s.text} className={`ws-is is-${s.tone}`}>{s.text}</span>)}
        <button className="link-btn ws-open-label" onClick={() => openWorkspace(ws.id)}>Open plan</button>
      </div>
      <Fold open={expanded}>
        <div className="ws-peek">
          {ws.plan.map((step) => (
            <label key={step.id}>
              <input type="checkbox" checked={!!step.done} onChange={() => void changeWorkspaces((list) => stepDone(list, ws.id, step.id, !step.done, Date.now()))} />
              <span>{step.text}</span>
            </label>
          ))}
          {live.map((a) => <button key={a.id} type="button" onClick={() => goToThread(a.id)}>
            <b>{a.name}</b><span>{saysNow(index, a)}</span>
          </button>)}
          {!live.length && !all && <span>No open threads yet.</span>}
        </div>
      </Fold>
      {site?.kind === "site" && <HomePreview site={site} workspace={ws.id} agent={agent?.id} choice={choice} />}
    </article>
  );
}

/** A short arc per step, one continuous track for a long plan. */
function PlanMeter({ done, all }: { done: number; all: number }) {
  const gap = all > 1 && all <= 16 ? 2 : 0;
  return (
    <span className="ws-plan-meter" role="progressbar" aria-label="Plan progress" aria-valuenow={done} aria-valuemin={0} aria-valuemax={all}>
      <svg viewBox="0 0 48 48" fill="none" strokeWidth="4" aria-hidden>
        <circle cx="24" cy="24" r="21" pathLength="100" stroke="currentColor" strokeDasharray={gap ? `${100 / all - gap} ${gap}` : undefined} />
        {done > 0 && <circle cx="24" cy="24" r="21" pathLength="100" stroke="var(--st-done)"
          strokeDasharray={`${100 * done / all - gap} 100`} />}
      </svg>
      {all < 100 ? `${done}/${all}` : `${Math.floor(done / all * 100)}%`}
    </span>
  );
}

/** The sidebar's projects in its order, each opening to its workspaces. */
export function HomeProjects() {
  const state = useAppState();
  const projects = sidebarList(sortedProjects(state), state.prefs).shown;
  const under = useProjectWorkspaces();
  if (!projects.length) return null;
  return (
    <section aria-labelledby="home-projects">
      <h3 id="home-projects">Projects</h3>
      <Group id="home.projects" items={projects} limit={PROJECTS}>
        {(shown) => shown.map((p) => <ProjectLine key={p.id} project={p} workspaces={under.get(p.id) ?? []} />)}
      </Group>
    </section>
  );
}

function ProjectLine({ project, workspaces }: { project: Project; workspaces: Workspace[] }) {
  const state = useAppState();
  const opened = useOpened();
  const [open, setOpen] = useState(false);
  const items = itemsIn(state, projectAgents(state, project.id));
  return (
    <div className="ws-project">
      <button type="button" className="ws-project-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="group-chev" aria-hidden>
          ▸
        </span>
        <ProjectIcon project={project} size={16} />
        <span className="ws-pick-name">{project.name}</span>
        <small>
          {workspaces.length > 0 && `${count(workspaces.length, "workspace")} · `}
          {count(items.length, "thread")}
        </small>
      </button>
      <Fold open={open}>
        {open && (
          <div className="ws-project-in">
            {byRecent(workspaces, opened).map((w) => (
              <button key={w.id} type="button" className="ws-option" onClick={() => openWorkspace(w.id)}>
                <WorkspaceGlyph />
                <span className="ws-pick-name">{w.name}</span>
                {w.machine && <span className="machine-tag">{w.machine}</span>}
                <small>{count(w.threads.length, "thread")}</small>
              </button>
            ))}
            <Group id={`home.project.${project.id}`} items={items.filter((i) => !workspaceOf(workspaces, i.lead.id) && !workspaceOf(workspaces, heldAs(state, i.lead).id))} limit={LOOSE}>
              {(shown) => shown.map((i) => <SideThreadRow key={i.key} agent={i.lead} item={i} inProject onOpen={() => goToThread(i.opens.id)} />)}
            </Group>
            <p className="ws-project-acts">
              <button type="button" className="link-btn" onClick={() => askWorkspace({ kind: "new", project: project.id })}>
                New workspace
              </button>
              <button type="button" className="link-btn link-quiet" onClick={() => showInList(project.id)}>
                Show in the list
              </button>
            </p>
          </div>
        )}
      </Fold>
    </div>
  );
}
