// The inspector's head and its Plan and Details tabs: where the thread runs
// (machine, repo, branch and checkout), its latest todo list, and what it
// runs with, down to its MCP servers as its log last said them
// (inspectorThread.ts).
import { headName, treeName } from "../nebula/copies";
import { copyCommit } from "../nebula/copyName.ts";
import { useMemo } from "react";
import { useAppState } from "../nebula/store";
import { PERMISSION_LABELS } from "../nebula/cards";
import { permissionsOf } from "../nebula/threadCare";
import { detailRows, mcpRows, threadPlan } from "../nebula/inspectorThread";
import { todosDone } from "../nebula/readerTodos";
import { ago } from "../nebula/mainSync";
import type { Agent, Worktree } from "../nebula/types";
import { useTranscript } from "./reader/useTranscript";
import { TodoList } from "./reader/Steps";
import { copy } from "./reader/Md";
import { MachineTag, useMachine } from "./MachineTag";
import { Empty } from "./Marks";
import { InspectorWorkspace } from "./WorkspacePlan";
import { keepTasks, cleanStep } from "../nebula/workspaces";
import { changeWorkspaces, heldAs, workspaceFor } from "../nebula/workspaceStore";
import "./inspectorThread.css";

/** Over every tab: the machine, the repo, the branch (copyable) and the
 *  checkout's folder. */
export function InspectorWhere({ worktree }: { worktree: Worktree }) {
  const state = useAppState();
  const { machine } = useMachine(worktree.id);
  const project = state.projects[worktree.project_id];
  const git = state.git[worktree.id];
  const known = git && !("error" in git) ? git : null;
  const branch = known ? headName(worktree, known) : treeName(worktree);
  // On no branch, its commit is what there is to copy.
  const commit = known ? (known.branch ? "" : (known.head ?? "")) : copyCommit(worktree);
  return (
    <section className="insp-where" aria-label="Where it runs">
      <p className="insp-where-line">
        {machine ? <MachineTag id={worktree.id} /> : <span className="insp-where-here" title="Runs on this Mac">This Mac</span>}
        <span className="insp-where-repo" title={project?.repo_path}>
          {project?.name ?? "Unknown project"}
        </span>
      </p>
      <p className="insp-where-line">
        <BranchGlyph />
        <code className="insp-where-branch" title={commit ? `On no branch, at commit ${commit.slice(0, 7)}` : branch}>
          {branch}
        </code>
        <button className="link-btn insp-quiet insp-where-copy" onClick={() => (commit ? copy(commit, "the commit") : copy(branch, "the branch name"))} aria-label={commit ? `Copy the commit, ${commit.slice(0, 7)}` : `Copy the branch name, ${branch}`}>
          Copy
        </button>
      </p>
      <p className="insp-where-path" title={worktree.path}>
        {worktree.path}
      </p>
    </section>
  );
}

function BranchGlyph() {
  return (
    <svg className="insp-where-glyph" width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <circle cx="4.5" cy="3.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="4.5" cy="12.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="11.5" cy="5.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M4.5 5.1v5.8M11.5 7.1c0 2.4-2.2 3-5.6 3.9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

const NO_THREAD = <Empty className="insp-empty" icon="panel" line="No thread open. Open one to see its plan and details here." />;

/** The workspace's plan, when it's in one, over the thread's own. */
export function InspectorPlan({ agent }: { agent: Agent | undefined }) {
  if (!agent) return NO_THREAD;
  return (
    <div className="insp-scroll insp-pad">
      <InspectorWorkspace agent={agent} />
      <Plan agent={agent} />
    </div>
  );
}

/** The thread's latest todo list, whichever turn left it. */
function Plan({ agent }: { agent: Agent }) {
  const t = useTranscript(agent);
  const plan = useMemo(() => (t ? threadPlan(t.entries) : null), [t?.entries]);
  const state = useAppState();
  const grouped = workspaceFor(state, agent);
  // Under a workspace's plan, having none of its own needs no saying.
  if (grouped && !plan) return null;
  if (!t) return <p className="insp-empty">Reading the thread…</p>;
  if (!plan) return <Empty className="insp-empty" icon="list" line="No plan yet. When the thread keeps a todo list, it shows here." />;
  const thread = heldAs(state, agent).id;
  const kept = new Set(grouped?.plan.filter((s) => s.threads?.includes(thread)).map((s) => s.text));
  const hasNew = plan.list.some((t) => !kept.has(cleanStep(t.content)));
  return (
    <section className="insp-card insp-plan" aria-label={grouped ? "This thread's tasks" : "Plan"}>
      <p className="insp-card-head">
        <span className="insp-card-title">{grouped ? "This thread's tasks" : "Tasks"}</span>
        <span className="insp-plan-count">{todosDone(plan.list).replace("/", " of ")} done</span>
      </p>
      {!plan.current && <p className="insp-plan-when">From an earlier turn, {ago(plan.at * 1000, Date.now())}</p>}
      <TodoList todos={plan.list} />
      {grouped && hasNew && (
        <button type="button" className="link-btn" title="Copy new tasks and their checkmarks to the shared plan"
          onClick={() => void changeWorkspaces((list) => keepTasks(list, grouped.id, thread, plan.list, Date.now()))}>
          Keep in workspace plan
        </button>
      )}
    </section>
  );
}

/** Model, effort, permissions, when it started, its turns and its MCP servers. */
export function InspectorDetails({ agent }: { agent: Agent | undefined }) {
  return agent ? <Details agent={agent} /> : NO_THREAD;
}

function Details({ agent }: { agent: Agent }) {
  const state = useAppState();
  const t = useTranscript(agent);
  const projectId = state.worktrees[agent.worktree_id]?.project_id;
  const permission = agent.kind === "claude" && projectId ? PERMISSION_LABELS[permissionsOf(state, projectId).level] : null;
  const rows = detailRows(agent, t, permission, Date.now());
  const servers = mcpRows(t?.mcp);
  return (
    <div className="insp-scroll insp-pad">
      <section className="insp-card" aria-label="Details">
        <dl className="insp-details">
          {rows.map((r) => (
            <div key={r.label} className="insp-detail">
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="insp-card" aria-label="MCP servers">
        <p className="insp-card-head">
          <span className="insp-card-title">MCP servers</span>
          {servers && t?.mcp && <span className="insp-plan-count">As of the last turn, {ago(t.mcp.at, Date.now())}</span>}
        </p>
        {!t ? (
          <span className="git-muted">Reading the thread…</span>
        ) : !servers ? (
          <span className="git-muted">No MCP servers reported</span>
        ) : (
          <ul className="insp-mcp">
            {servers.map((s) => (
              <li key={s.name} className={`insp-mcp-row is-${s.state}`}>
                <span className="insp-mcp-dot" aria-hidden />
                <span className="insp-mcp-name" title={s.name}>
                  {s.name}
                </span>
                <span className="insp-mcp-state">{s.line}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
