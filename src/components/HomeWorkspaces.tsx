// Home's way into your work by place: the workspaces you were in last, each
// with what's next and how its threads stand, and every project with its
// workspaces and the threads in none (workspaces.ts). Chatting and starting a
// task need neither.
import { useState } from "react";
import { isHidden, sidebarList } from "../nebula/hiddenProjects";
import { itemsHolding, itemsIn } from "../nebula/itemsNow";
import { needsYou } from "../nebula/inboxFeed";
import { relativeTime } from "../nebula/status";
import { onMachine } from "../nebula/remote";
import { machineFilterOf, projectAgents, sortedProjects, useAppState, type State } from "../nebula/store";
import { useThreadIndex } from "../nebula/threadIndex";
import type { Agent, Project } from "../nebula/types";
import { byRecent, progress, projectOf, resumesAt, usedAt, workspaceOf, type Workspace } from "../nebula/workspaces";
import { askWorkspace, goToThread, heldAs, openWorkspace, resumeWorkspace, useOpened, useWorkspaces } from "../nebula/workspaceStore";
import { Fold } from "./Fold";
import { Group } from "./Group";
import { useProjectWorkspaces } from "./ProjectWorkspaces";
import { ProjectIcon } from "./ProjectIcon";
import { RowProject, SideThreadRow } from "./SideThreadRow";
import { showInList } from "./showInList";
import { folderName, saysNow } from "./Workspace";
import { WorkspaceGlyph } from "./WorkspaceBar";
import "./workspaces.css";

const RECENT = 4;
const PROJECTS = 5;
const LOOSE = 5;

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** How a workspace's threads stand, in words; what needs you first. */
function standing(threads: Agent[]): { text: string; tone: string }[] {
  const of = (is: (a: Agent) => boolean) => threads.filter(is).length;
  return [
    { n: of((a) => needsYou(a) === "waiting"), word: (n: number) => `${n} ${n === 1 ? "needs" : "need"} you`, tone: "waiting" },
    { n: of((a) => needsYou(a) === "unread"), word: (n: number) => `${n} unread`, tone: "unread" },
    { n: of((a) => a.status === "running"), word: (n: number) => `${n} running`, tone: "running" },
  ].flatMap(({ n, word, tone }) => (n ? [{ text: word(n), tone }] : []));
}

/** Its threads that are here and not put away, with the reviews of them. */
const liveIn = (s: State, w: Workspace): Agent[] =>
  itemsHolding(s, w.threads.map((t) => s.agents[t]).filter((a): a is Agent => !!a && !a.archived)).flatMap(({ item }) => item.threads);

export function RecentWorkspaces() {
  const state = useAppState();
  const opened = useOpened();
  const filter = machineFilterOf(state);
  const list = byRecent(useWorkspaces().filter((w) => onMachine(filter, w.machine) && !isHidden(state.prefs, w.repo)), opened);
  if (!list.length && !sortedProjects(state).length) return null;
  return (
    <section aria-labelledby="home-workspaces">
      <h3 id="home-workspaces">
        Workspaces
        <button type="button" className="link-btn" onClick={() => askWorkspace({ kind: "new" })}>
          New workspace
        </button>
      </h3>
      {list.length ? (
        <div className="ws-cards">
          <Group id="home.workspaces" items={list} limit={RECENT}>
            {(shown) => shown.map((w) => <Card key={w.id} ws={w} at={usedAt(w, opened)} last={opened[w.id]?.thread} />)}
          </Group>
        </div>
      ) : (
        <p className="ws-none">Keep threads that go together in one place, with a plan beside them.</p>
      )}
    </section>
  );
}

function Card({ ws, at, last }: { ws: Workspace; at: number; last?: string }) {
  const state = useAppState();
  const index = useThreadIndex();
  const project = projectOf(state, ws);
  const { done, all, next } = progress(ws.plan);
  const agent = resumesAt(state, ws, last);
  const says = agent ? saysNow(index, agent) : "";
  return (
    <article className="ws-tile">
      <button type="button" className="ws-tile-open" onClick={() => resumeWorkspace(ws.id)} title={agent ? `Back to ${agent.name}, with the plan beside it` : "Open the workspace"}>
        <span className="ws-tile-name">{ws.name}</span>
        <span className="ws-tile-age">{relativeTime(at)}</span>
        <span className="ws-tile-line">
          {project ? <RowProject project={project} /> : <span>{folderName(ws)}</span>}
          {ws.machine && <span className="machine-tag">{ws.machine}</span>}
          {standing(liveIn(state, ws)).map((s) => (
            <span key={s.tone} className={`ws-is is-${s.tone}`}>
              {s.text}
            </span>
          ))}
        </span>
        {next && <span className="ws-tile-says">Next: {next.text}</span>}
        {agent && (
          <span className="ws-tile-says">
            <b>{agent.name}</b>
            {says && ` · ${says}`}
          </span>
        )}
      </button>
      <button type="button" className="ws-tile-more" onClick={() => openWorkspace(ws.id)} title="Its whole plan and every thread">
        <WorkspaceGlyph />
        {count(ws.threads.length, "thread")}
        {all > 0 && <><span>{done} of {all} done</span><progress aria-label="Plan progress" value={done} max={all} /></>}
        <span className="ws-open-label">Open plan</span>
      </button>
    </article>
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
