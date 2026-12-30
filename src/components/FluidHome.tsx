import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { sidebarList } from "../nebula/hiddenProjects";
import { getState, listedProject, projectAgents, sortedProjects, useAppState } from "../nebula/store";
import { openThreads } from "../nebula/threadsNav";
import { askWorkspace, newThreadIn, openWorkspace, useOpened } from "../nebula/workspaceStore";
import { entersAt, leadOf } from "../nebula/workspaceLead";
import { progress, byRecent, type Workspace } from "../nebula/workspaces";
import { MachineSwitch } from "../web/machines";
import { useLook } from "./fluidDesign";
import { FluidArt } from "./FluidArt";
import { openFrom } from "./fluidMotion";
import { FluidBoard, openFluidThread } from "./FluidBoard";
import { FluidNow } from "./FluidNow";
import { ProjectIcon } from "./ProjectIcon";
import { useProjectWorkspaces } from "./ProjectWorkspaces";

// Browsing must never quietly redirect a draft. Only the explicit task
// action in the menu changes the destination in Home's existing composer.
let last = { project: "", workspace: "" };
/** The workspace each project's board was left on. */
const left = new Map<string, string>();
/** The project the app was on while Home was last up. */
let wasOn: string | null | undefined;
/** Where Home opens: as you left it, or on the project you've gone to since,
 *  that one as you left it. */
function returning(): At {
  const s = getState();
  const now = s.selectedProject && listedProject(s, s.selectedProject);
  if (!now || !last.project || s.selectedProject === wasOn || now === last.project) return last;
  return (last = { project: now, workspace: left.get(now) ?? "" });
}

interface At { project: string; workspace: string }

/** `at`: where it opens, when that isn't where you left it. Without a box
 *  under it (FluidPull.tsx) there's no `add` or `task`. */
export function FluidHome({ add, task, at }: { add?: () => void; task?: (id: string) => void; at?: At }) {
  const s = useAppState();
  const quiet = useLook().header === "quiet";
  const projects = sidebarList(sortedProjects(s), s.prefs).shown;
  const under = useProjectWorkspaces();
  const [where, setWhere] = useState(() => at ?? returning());
  // Opening a thread changes the project and the view at once, so what counts
  // is the one it was on before.
  useEffect(() => {
    if (!at && s.view === "home") wasOn = s.selectedProject;
  }, [at, s.view, s.selectedProject]);
  function browse(project: string, workspace = "") {
    last = { project, workspace };
    left.set(project, workspace);
    setWhere(last);
  }
  const selected = s.selectedProject && listedProject(s, s.selectedProject);
  const project = projects.find((p) => p.id === where.project) ?? projects.find((p) => p.id === selected) ?? projects[0];
  // Home opens with the project it's on in view, however long the list; only the list itself moves.
  const list = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = list.current;
    const row = nav?.querySelector('[aria-current="true"]');
    if (!nav || !row) return;
    const at = row.getBoundingClientRect();
    const box = nav.getBoundingClientRect();
    if (at.top < box.top || at.bottom > box.bottom) nav.scrollTop += at.top - box.top - (box.height - at.height) / 2;
    if (at.left < box.left || at.right > box.right) nav.scrollLeft += at.left - box.left - (box.width - at.width) / 2;
  }, [project?.id]);
  const workspaces = project && under.get(project.id);
  const ws = workspaces?.find((w) => w.id === where.workspace);
  const agents = project ? projectAgents(s, project.id) : [];
  const next = ws && progress(ws.plan).next;
  const actions = !project ? [] : [
    { label: "New workspace", run: () => askWorkspace({ kind: "new", project: project.id }) },
    ...(task ? [{ label: "New task in this project", hint: "Use this project for the composer below", run: () => task(project.id) }] : []),
    { label: "Open in Threads", hint: "All active threads in " + project.name, run: () => openThreads({ project: project.id, tab: "active" }) },
  ];
  return (
    <div className="fluid-home" data-quiet={quiet}>
      <div className="sky-dust" aria-hidden="true" />
      <nav ref={list} className="fluid-projects" aria-label="Fluid projects">
        <div className="fluid-project-head">Projects{add && <button type="button" className="icon-btn" aria-label="Add project" onClick={add}>+</button>}</div>
        <MachineSwitch />
        {projects.map((p) => (
          <Fragment key={p.id}>
            <button type="button" className="fluid-project" aria-current={p.id === project.id} title={p.name} onClick={() => browse(p.id)}>
              <ProjectIcon project={p} size={26} />
              <span>{p.name}</span>
            </button>
            {p.id === project?.id && !!workspaces?.length && <Resume list={workspaces} choose={(id) => browse(p.id, id)} />}
          </Fragment>
        ))}
      </nav>
      {project ? <div className="fluid-center">
        <FluidNow />
        <FluidBoard scope={ws ? "workspace-" + ws.id : "project-" + project.id} ws={ws}
          agents={ws ? agents.filter((a) => ws.threads.includes(a.id)) : agents}
          actions={actions}
          trail={<div className="fluid-trail">
            <b title={project.name}><span className="sr-only">Project </span>{project.name}</b>
            <span aria-hidden="true">/</span>
            <label>
              <span>{ws?.name ?? "All threads"}</span>
              <select aria-label="Workspace" title={ws?.name ?? "All threads"} value={ws?.id ?? ""} onChange={(e) => browse(project.id, e.target.value)}>
                <option value="">All threads</option>
                {workspaces?.map((w) => <option value={w.id} key={w.id}>{w.name}{w.machine ? " · " + w.machine : ""}</option>)}
              </select>
            </label>
          </div>}
          primary={ws && <>
            <button type="button" onClick={() => openWorkspace(ws.id)}>Open plan</button>
            <button type="button" onClick={() => newThreadIn(ws)}>New thread</button>
            {!leadOf(s, ws) && <button type="button" onClick={() => askWorkspace({ kind: "lead", id: ws.id })}>Start lead</button>}
          </>}
          next={ws && next && <button type="button" className="fluid-next" title={next.text} onClick={() => openWorkspace(ws.id)}>Next · {next.text}</button>}
        />
      </div> : <div className="fluid-empty">{add ? <>Chat below or <button type="button" className="link-btn" onClick={add}>add a project</button></> : "No projects here yet."}</div>}
    </div>
  );
}

function Resume({ list, choose }: { list: Workspace[]; choose: (id: string) => void }) {
  const opened = useOpened();
  const s = useAppState();
  return <div role="group" className="fluid-resume" aria-label="Resume a workspace">
    {byRecent(list, opened).slice(0, 6).map((w) => {
      const a = entersAt(s, w, opened[w.id]?.thread);
      const { done, all, next } = progress(w.plan);
      const resume = a && !a.archived ? a : undefined;
      const lead = leadOf(s, w);
      return <button key={w.id} type="button" title={next?.text || resume?.name || w.name} onClick={(e) => {
        choose(w.id);
        if (resume) openFrom(e.currentTarget, "workspace-" + w.id, resume.id, () => openFluidThread(resume));
        else openWorkspace(w.id);
      }}>
        <FluidArt name={w.name} item={w.items?.[0]} />
        <span>{!resume ? "Plan" : lead ? "Lead" : "Resume"} · {w.name}
          <small>{!!all && done + "/" + all + " · "}{(lead && next?.text) || resume?.name || next?.text || "Workspace"}</small>
        </span>
      </button>;
    })}
  </div>;
}
