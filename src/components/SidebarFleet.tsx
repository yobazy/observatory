// The other machines in the sidebar (S76): the sidebar is by project, not by
// machine. A project on this Mac that lives on a paired machine too gains
// that machine's threads, each marked with its machine; a project only on
// other machines follows the list as a row marked with where it is. A
// remote thread opens in its machine's own window, on that thread, where
// its transcript, reply, terminal, git and files work through that
// machine's server; nothing here acts on it (no editor, Finder, browser,
// checks, check-ins, auto close, leads or queues: it isn't in this window's
// store at all).
import { useState } from "react";
import { openSettings } from "../nebula/store";
import { openRemoteThread, useAcross, useRemoteMachines } from "../nebula/fleet/useFleet";
import type { HostThread } from "../nebula/projectThreads";
import type { Remote } from "../nebula/fleet/across";
import type { Project } from "../nebula/types";
import { harnessLabel, relativeTime, statusLabel } from "../nebula/status";
import { AgentDot } from "./StatusDot";
import { ProjectIcon } from "./ProjectIcon";
import { StatusPips } from "./SidebarParts";
import "./fleet.css";

/** The machines reached now, by host id. */
function useOnline(): Set<string> {
  return new Set(useRemoteMachines().filter((m) => m.online).map((m) => m.machine.id));
}

export function MachineMark({ name, off }: { name: string; off?: boolean }) {
  return (
    <span className={`machine-mark${off ? " is-off" : ""}`} title={off ? `On ${name}, not reached now: as last seen` : `On ${name}`}>
      {name}
    </span>
  );
}

const counts = (threads: HostThread[]) => ({
  needs: threads.filter((t) => t.agent.status === "needs_feedback").length,
  running: threads.filter((t) => t.agent.status === "running").length,
  unseen: threads.filter((t) => t.agent.status === "finished" && t.agent.unseen).length,
});

function RemoteRow({ t, online }: { t: HostThread; online: boolean }) {
  const branch = t.worktree && !t.worktree.is_main ? t.worktree.branch : null;
  return (
    <button
      className={`side-row remote-row${online ? "" : " is-off"}`}
      data-remote-agent={t.key}
      onClick={() => openRemoteThread(t.hostId, t.agent.id)}
      title={`${t.agent.name}, on ${t.hostName}${online ? "" : " (not reached now)"}. Opens in ${t.hostName}'s window.`}
    >
      <span className="side-row-name">
        {t.agent.name}
        <MachineMark name={t.hostName} off={!online} />
      </span>
      <span className="side-row-age">{relativeTime(t.agent.status_changed_at)}</span>
      <span className="side-row-sub">
        <AgentDot agent={t.agent} label={statusLabel(t.agent)} />
        <span className="side-row-agent">{harnessLabel(t.agent)}</span>
        {branch && (
          <>
            <span className="row-detail-separator" aria-hidden>
              ·
            </span>
            <span className="side-row-text">{branch}</span>
          </>
        )}
      </span>
    </button>
  );
}

function RemoteList({ threads, label }: { threads: HostThread[]; label: string }) {
  const online = useOnline();
  return (
    <ul className="remote-list" aria-label={label}>
      {threads.map((t) => (
        <li key={t.key}>
          <RemoteRow t={t} online={online.has(t.hostId)} />
        </li>
      ))}
    </ul>
  );
}

/** The other machines' threads in one of this Mac's projects, under its own. */
export function RemoteThreads({ projectId }: { projectId: string }) {
  const e = useAcross().elsewhere[projectId];
  if (!e?.threads.length) return null;
  const where = e.machines.join(" · ");
  return (
    <section className="band remote-band">
      <header className="band-head">
        <span className="band-title remote-title">On {where}</span>
      </header>
      <RemoteList threads={e.threads} label={`Threads on ${where}`} />
    </section>
  );
}

/** After a project's name: the other machines it's on, and how many of
 *  their threads wait on you. */
export function ElsewhereMark({ projectId }: { projectId: string }) {
  const e = useAcross().elsewhere[projectId];
  if (!e) return null;
  const waiting = counts(e.threads).needs;
  return (
    <span className="elsewhere-mark" title={`Also on ${e.machines.join(", ")}${waiting ? `: ${waiting} waiting on you there` : ""}`}>
      {e.machines.map((m) => (
        <MachineMark key={m} name={m} />
      ))}
      {waiting > 0 && <span className="pip pip-needs_feedback" aria-hidden />}
    </span>
  );
}

const asProject = (r: Remote): Project => {
  const at = r.group.locations[0];
  return { id: r.group.key, name: r.group.name, repo_path: at.path, sort_order: 0 } as Project;
};

function RemoteProject({ r }: { r: Remote }) {
  const [open, setOpen] = useState(false);
  const online = useOnline();
  const where = r.group.locations.map((l) => l.hostName);
  const reached = r.group.locations.some((l) => online.has(l.hostId));
  const c = counts(r.threads);
  return (
    <li className={`river-item remote-project${open ? " is-open" : ""}`}>
      <button
        className={`project-row${reached ? "" : " is-off"}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={`${r.group.name}: on ${where.join(" and ")}, not on this Mac.\n${r.group.detail}\nClick to ${open ? "fold" : "show"} its threads; each opens in its machine's window.`}
      >
        <span className="project-line">
          <span className="river-chev" aria-hidden>
            ▸
          </span>
          <ProjectIcon project={asProject(r)} />
          <span className="project-name">{r.group.name}</span>
          <span className="elsewhere-mark">
            <span className="elsewhere-on">on</span>
            {where.map((m) => (
              <MachineMark key={m} name={m} off={!reached} />
            ))}
          </span>
          <span className="project-meta">
            <StatusPips needs={c.needs} running={c.running} unseen={c.unseen} />
          </span>
        </span>
      </button>
      {open &&
        (r.threads.length ? (
          <RemoteList threads={r.threads} label={`${r.group.name}'s threads`} />
        ) : (
          <p className="remote-empty">No threads there.</p>
        ))}
    </li>
  );
}

/** Projects only on other machines, after this Mac's; and a line for each
 *  paired machine that needs you to do something (pair again, update). */
export function RemoteProjects() {
  const { remote } = useAcross();
  const machines = useRemoteMachines();
  const stuck = machines.filter((m) => m.status === "revoked" || m.status === "old" || m.status === "unpaired");
  if (!remote.length && !stuck.length) return null;
  return (
    <ul className="project-list remote-projects" aria-label="On other machines">
      {remote.map((r) => (
        <RemoteProject key={r.group.key} r={r} />
      ))}
      {stuck.map((m) => (
        <li key={m.machine.id}>
          <button className="link-btn machine-notice" onClick={() => openSettings({ tab: "Machines", row: "paired-machines" })}>
            {m.reason}
          </button>
        </li>
      ))}
    </ul>
  );
}
