import { useState } from "react";
import { sidebarList } from "../nebula/hiddenProjects";
import { listedProject, projectAgents, sortedProjects, useAppState } from "../nebula/store";
import { openThreads } from "../nebula/threadsNav";
import { askWorkspace, newThreadIn, openWorkspace } from "../nebula/workspaceStore";
import { progress } from "../nebula/workspaces";
import { MachineSwitch } from "../web/machines";
import { FluidBoard } from "./FluidBoard";
import { ProjectIcon } from "./ProjectIcon";
import { useProjectWorkspaces } from "./ProjectWorkspaces";

// Browsing must never quietly redirect a draft. Only the explicit task
// button below changes the destination in Home's existing composer.
let last = { project: "", workspace: "" };

export function FluidHome({ add, task }: { add: () => void; task: (id: string) => void }) {
  const s = useAppState();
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
  return (
    <div className="fluid-home">
      <div className="sky-dust" aria-hidden="true" />
      <nav className="fluid-projects" aria-label="Fluid projects">
        <div className="fluid-project-head">Projects<button type="button" className="icon-btn" aria-label="Add project" onClick={add}>+</button></div>
        <MachineSwitch />
        {projects.map((p) => (
          <button type="button" className="fluid-project" key={p.id} aria-current={p.id === project.id} title={p.name} onClick={() => browse(p.id)}>
            <ProjectIcon project={p} size={26} />
            <span>{p.name}</span>
          </button>
        ))}
      </nav>
      {project ? <div className="fluid-center">
        <div className="fluid-scope">
          <div><small>Project</small><b title={project.name}>{project.name}</b></div>
          <label><small>Workspace</small>
            <select value={ws?.id ?? ""} onChange={(e) => browse(project.id, e.target.value)}>
              <option value="">All threads</option>
              {workspaces?.map((w) => <option value={w.id} key={w.id}>{w.name}{w.machine ? " · " + w.machine : ""}</option>)}
            </select>
          </label>
          {ws ? <>
            <button type="button" className="link-btn" onClick={() => openWorkspace(ws.id)}>Open plan</button>
            <button type="button" className="link-btn" onClick={() => newThreadIn(ws)}>New thread</button>
          </> : <>
            <button type="button" className="link-btn" onClick={() => askWorkspace({ kind: "new", project: project.id })}>New workspace</button>
            <button type="button" className="link-btn" title="Set the project for the message below" onClick={() => task(project.id)}>Task here</button>
            <button type="button" className="link-btn" onClick={() => openThreads({ project: project.id, tab: "active" })}>Threads</button>
          </>}
        </div>
        {ws && next && <button type="button" className="fluid-next" title={next.text} onClick={() => openWorkspace(ws.id)}>Next · {next.text}</button>}
        <FluidBoard scope={ws ? "workspace-" + ws.id : "project-" + project.id} ws={ws}
          agents={ws ? agents.filter((a) => ws.threads.includes(a.id)) : agents} />
      </div> : <div className="fluid-empty">Chat below or <button type="button" className="link-btn" onClick={add}>add a project</button></div>}
    </div>
  );
}
