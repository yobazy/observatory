import { Fragment, useState } from "react";
import { sidebarList } from "../nebula/hiddenProjects";
import { listedProject, projectAgents, sortedProjects, useAppState } from "../nebula/store";
import { openThreads } from "../nebula/threadsNav";
import { askWorkspace, newThreadIn, openWorkspace, useOpened } from "../nebula/workspaceStore";
import { progress, byRecent, resumesAt, type Workspace } from "../nebula/workspaces";
import { MachineSwitch } from "../web/machines";
import { useLook } from "./fluidDesign";
import { Part } from "./launch/RunLine";
import { FluidArt } from "./FluidArt";
import { openFrom } from "./fluidMotion";
import { FluidBoard, openFluidThread } from "./FluidBoard";
import { ProjectIcon } from "./ProjectIcon";
import { useProjectWorkspaces } from "./ProjectWorkspaces";

// Browsing must never quietly redirect a draft. Only the explicit task
// button below changes the destination in Home's existing composer.
let last = { project: "", workspace: "" };

export function FluidHome({ add, task }: { add: () => void; task: (id: string) => void }) {
  const s = useAppState();
  const quiet = useLook().header === "quiet";
  const projects = sidebarList(sortedProjects(s), s.prefs).shown;
  const under = useProjectWorkspaces();
  const [where, setWhere] = useState(last);
  function browse(project: string, workspace = "") {
    last = { project, workspace };
    setWhere(last);
  }
  const selected = s.selectedProject && listedProject(s, s.selectedProject);
  const project = projects.find((p) => p.id === where.project) ?? projects.find((p) => p.id === selected) ?? projects[0];
  const workspaces = project && under.get(project.id);
  const ws = workspaces?.find((w) => w.id === where.workspace);
  const agents = project ? projectAgents(s, project.id) : [];
  const next = ws && progress(ws.plan).next;
  const actions = !project ? [] : ws ? [
    { label: "Open plan", run: () => openWorkspace(ws.id) },
    { label: "New thread", run: () => newThreadIn(ws) },
  ] : [
    { label: "New workspace", run: () => askWorkspace({ kind: "new", project: project.id }) },
    { label: "Task here", run: () => task(project.id), note: "Set the project for the message below" },
    { label: "Threads", run: () => openThreads({ project: project.id, tab: "active" }) },
  ];
  return (
    <div className="fluid-home" data-quiet={quiet}>
      <div className="sky-dust" aria-hidden="true" />
      <nav className="fluid-projects" aria-label="Fluid projects">
        <div className="fluid-project-head">Projects<button type="button" className="icon-btn" aria-label="Add project" onClick={add}>+</button></div>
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
        <div className="fluid-scope">
          <div><small>Project</small><b title={project.name}>{project.name}</b></div>
          <label><small>Workspace</small>
            <select aria-label="Workspace" value={ws?.id ?? ""} onChange={(e) => browse(project.id, e.target.value)}>
              <option value="">All threads</option>
              {workspaces?.map((w) => <option value={w.id} key={w.id}>{w.name}{w.machine ? " · " + w.machine : ""}</option>)}
            </select>
          </label>
          {quiet ? <Part name="Project actions" words="More" items={actions.map((a) => ({
            label: a.note ?? (a.label === "Threads" ? "Browse project threads" : a.label), run: a.run,
          }))} /> : actions.map((a) =>
            <button key={a.label} type="button" className="link-btn" title={a.note} onClick={a.run}>{a.label}</button>)}
        </div>
        {ws && next && <button type="button" className="fluid-next" title={next.text} onClick={() => openWorkspace(ws.id)}>Next · {next.text}</button>}
        <FluidBoard scope={ws ? "workspace-" + ws.id : "project-" + project.id} ws={ws}
          agents={ws ? agents.filter((a) => ws.threads.includes(a.id)) : agents} />
      </div> : <div className="fluid-empty">Chat below or <button type="button" className="link-btn" onClick={add}>add a project</button></div>}
    </div>
  );
}

function Resume({ list, choose }: { list: Workspace[]; choose: (id: string) => void }) {
  const opened = useOpened();
  const s = useAppState();
  return <div role="group" className="fluid-resume" aria-label="Resume a workspace">
    {byRecent(list, opened).slice(0, 6).map((w) => {
      const a = resumesAt(s, w, opened[w.id]?.thread);
      const { done, all, next } = progress(w.plan);
      const resume = a && !a.archived ? a : undefined;
      return <button key={w.id} type="button" title={next?.text || resume?.name || w.name} onClick={(e) => {
        choose(w.id);
        if (resume) openFrom(e.currentTarget, "workspace-" + w.id, resume.id, () => openFluidThread(resume));
        else openWorkspace(w.id);
      }}>
        <FluidArt name={w.name} item={w.items?.[0]} />
        <span>{resume ? "Resume" : "Plan"} · {w.name}
          <small>{!!all && done + "/" + all + " · "}{resume?.name ?? next?.text ?? "Workspace"}</small>
        </span>
      </button>;
    })}
  </div>;
}
