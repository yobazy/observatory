// The workspaces' dialogs, mounted once and opened from anywhere
// (workspaceStore.ts askWorkspace): make one, put a thread in one, add
// threads, rename, ungroup. Only threads of the workspace's own project, on
// its machine, are offered.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { isChats } from "../nebula/chats";
import { showInspectorTab } from "../nebula/inspectorStore";
import { oneEach } from "../nebula/itemsNow";
import { threadLabel, useStandings } from "../nebula/standingNow";
import { flash, getState, listedProject, projectOfWorktree, threadAgents, useAppState, type State } from "../nebula/store";
import type { Agent, Project } from "../nebula/types";
import { canJoin, cleanName, left, NAME_MAX, projectOf, renamed, workspaceOf, type Workspace } from "../nebula/workspaces";
import { askWorkspace, canLinkThread, changeWorkspaces, heldAs, joinWorkspace, makeWorkspace, openWorkspace, takesWorkspaces, ungroup, useWorkspaceAsk, useWorkspaces, workspaceFor, type WorkspaceAsk } from "../nebula/workspaceStore";
import { ConfirmDialog, TextDialog, useEscape } from "./Dialogs";
import { DraftDialog } from "./PlanDraft";
import { Scrim } from "./Scrim";
import { LeadPick } from "./WorkspaceLeadDialog";
import "./workspaces.css";

const close = () => askWorkspace(null);
/** Past this many threads to pick from, a filter. */
const FILTER_FROM = 8;

export function WorkspaceDialogs() {
  const ask = useWorkspaceAsk();
  if (!ask) return null;
  return ask.kind === "draft" ? <DraftDialog key={ask.key} lead={ask.lead} askKey={ask.key} /> : <Asked ask={ask} />;
}

function Asked({ ask }: { ask: Exclude<WorkspaceAsk, { kind: "draft" }> }) {
  const list = useWorkspaces();
  const state = useAppState();
  const ws = "id" in ask ? list.find((w) => w.id === ask.id) : undefined;
  const asked = "thread" in ask && ask.thread ? state.agents[ask.thread] : undefined;
  // What it was about has gone (ungrouped elsewhere, a thread deleted).
  const lost = "id" in ask ? !ws : !!ask.thread && !asked;
  useEffect(() => {
    if (lost) close();
  }, [lost]);
  if (lost) return null;
  if (ask.kind === "new") return <NewWorkspace key={ask.thread ?? ask.project ?? ""} thread={asked && heldAs(state, asked)} listed={ask.project} />;
  if (ask.kind === "pick") return <PickWorkspace thread={heldAs(state, asked!)} />;
  if (ask.kind === "threads") return <AddThreads ws={ws!} />;
  if (ask.kind === "lead") return <LeadPick key={ws!.id} ws={ws!} />;
  if (ask.kind === "rename")
    return (
      <TextDialog
        d={{
          kind: "text",
          title: "Rename workspace",
          label: "Name",
          initial: ws!.name,
          submit: "Rename",
          onSubmit: async (name) => {
            if (!(await changeWorkspaces((l) => renamed(l, ws!.id, name, Date.now())))) throw new Error("It wasn't saved. Try again.");
          },
        }}
        onClose={close}
      />
    );
  const steps = ws!.plan.length;
  return (
    <ConfirmDialog
      d={{
        kind: "confirm",
        title: `Ungroup ${ws!.name}?`,
        message: `Its threads stay in the list, with everything in them.${steps ? ` Its plan (${steps} ${steps === 1 ? "step" : "steps"}) goes.` : ""}`,
        confirm: "Ungroup",
        onConfirm: async () => {
          if (!(await ungroup(ws!.id))) throw new Error("It wasn't saved. Try again.");
        },
      }}
      onClose={close}
    />
  );
}

/** A form on the scrim, with its own buttons at the foot. */
export function Form({ title, submit, ready, onSubmit, children, foot }: { title: string; submit?: string; ready?: boolean; onSubmit?: () => Promise<boolean>; children: ReactNode; foot?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  useEscape(close, busy);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !ready || !onSubmit) return;
    setBusy(true);
    // A failed save says so in the notice line, and the dialog stays.
    if (await onSubmit()) close();
    else setBusy(false);
  };
  return (
    <Scrim returnFocus onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <form className="dialog dialog-narrow" role="dialog" aria-modal="true" aria-labelledby="ws-dialog-title" onSubmit={(e) => void go(e)}>
        <h2 id="ws-dialog-title">{title}</h2>
        {children}
        <footer className="dialog-foot">
          <span className="hint">{foot}</span>
          <button type="button" className="btn" onClick={close} disabled={busy}>
            Cancel
          </button>
          {submit && (
            <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
              {submit}
            </button>
          )}
        </footer>
      </form>
    </Scrim>
  );
}

/** A project's open threads, one per piece of work, the latest first. Its
 *  own only: a copy of it on another machine has its own workspaces. */
function threadsOf(s: State, project: string | undefined): Agent[] {
  const mine = threadAgents(s).filter((a) => !a.archived && s.worktrees[a.worktree_id]?.project_id === project);
  const work = new Map(oneEach(s, mine).map((a) => heldAs(s, a)).map((a) => [a.id, a]));
  return [...work.values()].sort((a, b) => b.status_changed_at - a.status_changed_at);
}

const labelled = (s: State, p: Project) => (s.machineOf[p.id] ? `${p.name} on ${s.machineOf[p.id]}` : p.name);

function NewWorkspace({ thread, listed }: { thread?: Agent; listed?: string }) {
  const state = useAppState();
  const own = thread && projectOfWorktree(state, thread.worktree_id);
  const chat = isChats(own);
  // Listed as one, a project and its copies on other machines are still separate places.
  const projects = useMemo(
    () =>
      own && !chat
        ? [own]
        : Object.values(state.projects)
            .filter((p) => takesWorkspaces(p) && (!own || state.machineOf[own.id] === state.machineOf[p.id]) && (!listed || listedProject(state, p.id) === listed))
            .sort((a, b) => a.name.localeCompare(b.name) || Number(!!state.machineOf[a.id]) - Number(!!state.machineOf[b.id])),
    [own, chat, listed, state.projects, state.machineOf, state.repoOf],
  );
  const [at, setAt] = useState(own?.id ?? listed ?? state.selectedProject ?? "");
  const project = projects.find((p) => p.id === at) ?? projects[0];
  const [name, setName] = useState(thread ? cleanName(thread.name) : "");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(thread ? [thread.id] : []));
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.select(), []);
  useEffect(() => {
    if (!project) (flash("Add a project first (⌘O)."), close());
  }, [!project]);
  if (!project) return null;
  return (
    <Form
      title="New workspace"
      submit="Create"
      ready={!!name.trim()}
      onSubmit={async () => {
        const links = chat && thread ? [thread.id, ...picked] : [...picked];
        const id = await makeWorkspace(project, name, links);
        if (!id) return false;
        const { view, selectedSession: sel } = getState();
        // Made from the conversation you're in, you stay in it, its plan beside it.
        if (thread && links.includes(thread.id) && view === "sessions" && sel && "Agent" in sel && heldAs(getState(), getState().agents[sel.Agent] ?? thread).id === thread.id) showInspectorTab("plan");
        else openWorkspace(id);
        return true;
      }}
    >
      <label className="ws-field">
        Name
        <input ref={field} autoFocus className="setting-input" value={name} maxLength={NAME_MAX} placeholder="What it's for" onChange={(e) => setName(e.target.value)} />
      </label>
      {projects.length > 1 ? (
        <label className="ws-field">
          Project
          <select
            className="setting-input"
            value={project.id}
            onChange={(e) => {
              setAt(e.target.value);
              setPicked(new Set());
            }}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {labelled(state, p)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="dialog-note">In {labelled(state, project)}</p>
      )}
      {chat && thread && <p className="dialog-note">Links “{thread.name}” here. It stays in Chats. Agents don’t receive its messages.</p>}
      <Picks threads={threadsOf(state, project.id)} picked={picked} onPick={setPicked} />
    </Form>
  );
}

function AddThreads({ ws }: { ws: Workspace }) {
  const state = useAppState();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const project = projectOf(state, ws);
  const threads = threadsOf(state, project?.id).filter((a) => !ws.threads.includes(a.id));
  return (
    <Form title={`Add threads to ${ws.name}`} submit="Add" ready={picked.size > 0} onSubmit={() => joinWorkspace(ws.id, [...picked])}>
      {project ? <Picks threads={threads} picked={picked} onPick={setPicked} /> : <p className="dialog-note">Its project isn't here right now.</p>}
    </Form>
  );
}

/** Threads to tick. One in another workspace says so: ticked, it moves. */
function Picks({ threads, picked, onPick }: { threads: Agent[]; picked: ReadonlySet<string>; onPick: (next: ReadonlySet<string>) => void }) {
  const list = useWorkspaces();
  useStandings();
  const [find, setFind] = useState("");
  if (!threads.length) return <p className="dialog-note">No other open threads in this project. You can start one from the workspace.</p>;
  const q = find.trim().toLowerCase();
  const shown = threads.filter((a) => picked.has(a.id) || a.name.toLowerCase().includes(q));
  return (
    <fieldset className="ws-picks">
      <legend>Threads</legend>
      {threads.length > FILTER_FROM && <input type="search" className="setting-input" value={find} placeholder="Filter" aria-label="Filter threads" onChange={(e) => setFind(e.target.value)} />}
      <div className="ws-picks-list">
        {shown.map((a) => {
          const other = workspaceOf(list, a.id);
          return (
            <label key={a.id} className="ws-pick">
              <input
                type="checkbox"
                checked={picked.has(a.id)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(a.id);
                  else next.delete(a.id);
                  onPick(next);
                }}
              />
              <span className="ws-pick-name">{a.name}</span>
              <small>{other ? `Moves from ${other.name}` : threadLabel(a)}</small>
            </label>
          );
        })}
        {!shown.length && <p className="dialog-note">No thread by that name</p>}
      </div>
    </fieldset>
  );
}

/** Which workspace a thread goes in: its project's, a new one, or none. */
function PickWorkspace({ thread }: { thread: Agent }) {
  const state = useAppState();
  const list = useWorkspaces();
  const project = projectOfWorktree(state, thread.worktree_id);
  const now = workspaceFor(state, thread);
  const options = list.filter((w) => canJoin(state, w, thread));
  const [busy, setBusy] = useState(false);
  const [first] = useState(options.length === 0);
  // None to pick from: straight to making the first.
  if (first && canLinkThread(project)) return <NewWorkspace thread={thread} />;
  const run = async (save: Promise<boolean>, said: string) => {
    if (busy) return;
    setBusy(true);
    if (await save) {
      flash(said);
      close();
    } else setBusy(false);
  };
  return (
    <Form
      title={`Workspace for ${thread.name}`}
      foot={
        now && (
          <button type="button" className="link-btn" disabled={busy} onClick={() => void run(changeWorkspaces((l) => left(l, now.id, thread.id, Date.now())), `${thread.name} left ${now.name}`)}>
            Take it out
          </button>
        )
      }
    >
      {isChats(project) && <p className="dialog-note">Link this chat without moving it or sending its messages to agents.</p>}
      <div className="ws-picks-list" role="group" aria-label="Workspaces">
        {options.map((w) => (
          <button
            key={w.id}
            type="button"
            className="ws-option"
            aria-pressed={w.id === now?.id}
            disabled={busy}
            onClick={() => (w.id === now?.id ? close() : void run(joinWorkspace(w.id, [thread.id]), `${thread.name} is in ${w.name}`))}
          >
            <span className="ws-pick-name">{isChats(project) && `${projectOf(state, w)?.name ?? w.repo} / `}{w.name}</span>
            <small>{w.id === now?.id ? "It's here" : `${w.threads.length} ${w.threads.length === 1 ? "thread" : "threads"}`}</small>
          </button>
        ))}
        <button type="button" className="ws-option is-new" disabled={busy} onClick={() => askWorkspace({ kind: "new", thread: thread.id })}>
          New workspace…
        </button>
      </div>
    </Form>
  );
}
