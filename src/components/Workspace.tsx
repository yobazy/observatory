// A workspace's page: its plan with the whole width to itself, and its
// threads, each with where it stands and what was last said. Opening a thread
// goes back to the conversation; Esc does too. It opens from Home, ⌘K, the
// bar over a thread in it, and the inspector's Plan tab.
import { useRef, useState } from "react";
import { lastSaid } from "../nebula/chats";
import { itemOf, useItemFacts } from "../nebula/itemsNow";
import { relativeTime } from "../nebula/status";
import { setState, useAppState } from "../nebula/store";
import { useThreadIndex, type ThreadIndex } from "../nebula/threadIndex";
import type { Agent } from "../nebula/types";
import { leadOf } from "../nebula/workspaceLead";
import { byRecent, left, missing, projectOf, resumesAt, samePlace, usedAt, type Workspace } from "../nebula/workspaces";
import { askWorkspace, changeWorkspaces, goToThread, newThreadIn, openWorkspace, resumeWorkspace, toggleWorkspaceActive, useOpened, useShownWorkspace, useWorkspaces } from "../nebula/workspaceStore";
import { itemKey, itemLocation, setItem } from "../nebula/workspaceItems";
import { openItem } from "../nebula/workspaceDock";
import { LayoutSwitch, useFluid } from "./FluidLayout";
import { FluidBoard } from "./FluidBoard";
import { ContextMenu } from "./Menu";
import { MachineTag } from "./MachineTag";
import { Empty } from "./Marks";
import { useOverlayKeys } from "./Overlay";
import { StepDrafts } from "./PlanDraft";
import { ProjectIcon } from "./ProjectIcon";
import { SideThreadRow } from "./SideThreadRow";
import { planWords, WorkspacePlan } from "./WorkspacePlan";
import "./workspaces.css";

/** What a thread last said, in a line: its summary while that's of its
 *  latest turn, else the last thing you asked. */
export function saysNow(index: ThreadIndex, a: Agent): string {
  const entry = index[a.id];
  if (entry?.summary && entry.at === a.status_changed_at) return entry.summary;
  const said = lastSaid(a);
  return said ? `You: ${said}` : "";
}

export function WorkspaceView() {
  const id = useShownWorkspace();
  const ws = useWorkspaces().find((w) => w.id === id);
  return ws ? <Page key={ws.id} ws={ws} /> : <Gone />;
}

/** The page of one ungrouped meanwhile, from another window or the phone. */
function Gone() {
  const head = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(head);
  return (
    <section className="usage workspace" aria-labelledby="workspace-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="workspace-title" ref={head} tabIndex={-1}>
            Workspace
          </h1>
        </div>
      </header>
      <div className="usage-body">
        <Empty icon="threads" line="This workspace isn't here any more. Its threads are still in the list." action={{ label: "Go to Home", run: () => setState({ view: "home" }) }} />
      </div>
    </section>
  );
}

function Page({ ws }: { ws: Workspace }) {
  const fluid = useFluid();
  const state = useAppState();
  useItemFacts();
  const index = useThreadIndex();
  const opened = useOpened();
  const head = useRef<HTMLHeadingElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useOverlayKeys(head);
  const project = projectOf(state, ws);
  const threads = ws.threads.map((t) => state.agents[t]).filter((a): a is Agent => !!a);
  const lost = missing(state, ws);
  const lead = leadOf(state, ws);
  const last = resumesAt(state, ws, opened[ws.id]?.thread);
  const others = byRecent(useWorkspaces().filter((w) => w.id !== ws.id && samePlace(w, ws)), opened);
  const takeOut = (thread: string) => void changeWorkspaces((list) => left(list, ws.id, thread, Date.now()));
  return (
    <section className="usage workspace" aria-labelledby="workspace-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="workspace-title" ref={head} tabIndex={-1} title={ws.name}>
            {ws.name}
          </h1>
          <p className="usage-sub ws-where">
            {project ? <ProjectIcon project={project} size={14} /> : null}
            <span title={ws.repo}>{project?.name ?? folderName(ws)}</span>
            {project ? <MachineTag id={project.id} /> : ws.machine && <span className="machine-tag">{ws.machine}</span>}
          </p>
        </div>
        <div className="usage-controls">
          <LayoutSwitch />
          {threads.length > 0 && (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => resumeWorkspace(ws.id)} title="Back to the thread you had open here last, with the plan beside it">
              Resume
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => (lead ? goToThread(lead.id) : askWorkspace({ kind: "lead", id: ws.id }))} title="One thread to talk to about this whole workspace">
            {lead ? "Talk to lead" : "Start lead"}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => newThreadIn(ws)}>
            New thread
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Workspace actions"
            aria-haspopup="menu"
            aria-expanded={!!menu}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.right - 170, y: r.bottom + 4 });
            }}
          >
            ⋯
          </button>
        </div>
      </header>
      <div className="usage-body ws-page">
        {fluid && <FluidBoard scope={"workspace-" + ws.id} agents={threads.filter((a) => !a.archived)} ws={ws} />}
        <div className="ws-cols">
          <section aria-labelledby="ws-plan-head">
            <h2 id="ws-plan-head">
              Plan <small>{planWords(ws, fluid)}</small>
            </h2>
            <WorkspacePlan ws={ws} />
            <StepDrafts workspace={ws.id} />
            {!!ws.items?.length && (
              <section className="ws-kept" aria-label="Kept in this workspace">
                <h2>Kept here</h2>
                {!last && <p className="ws-none">Add a thread to open these beside a conversation.</p>}
                {ws.items.map((item) => {
                  const location = itemLocation(item);
                  return (
                    <div key={itemKey(item)}>
                      <button type="button" className="link-btn" title={location} disabled={!last} onClick={() => {
                        if (!last) return;
                        goToThread(last.id);
                        void openItem(ws.id, last.id, item);
                      }}>{location}</button>
                      <button type="button" className="icon-btn" aria-label={`Remove ${location} from workspace`} onClick={() => void changeWorkspaces((list) => setItem(list, ws.id, item, false, Date.now()))}>×</button>
                    </div>
                  );
                })}
              </section>
            )}
          </section>
          <section aria-labelledby="ws-threads-head">
            <h2 id="ws-threads-head">
              Threads
              <button type="button" className="link-btn" onClick={() => askWorkspace({ kind: "threads", id: ws.id })}>
                Add threads…
              </button>
            </h2>
            {!ws.threads.length && <p className="ws-none">No threads yet. Add ones you have, or start one here.</p>}
            <ul className="ws-threads">
              {threads.map((a) => {
                const says = saysNow(index, a);
                return (
                  <li key={a.id}>
                    <div className="ws-thread">
                      <SideThreadRow agent={a} item={itemOf(state, a)} inProject onOpen={() => goToThread(a.id)}>
                        {a.archived ? <small className="ws-archived">Archived</small> : a === lead && <small className="ws-lead">Lead</small>}
                      </SideThreadRow>
                      {says && <p title={says}>{says}</p>}
                    </div>
                    <TakeOut name={a.name} run={() => takeOut(a.id)} />
                  </li>
                );
              })}
              {lost.ids.map((t) => (
                <li key={t}>
                  <p className="ws-lost">{lost.why === "away" ? `A thread on ${ws.machine ?? "this machine"}, which isn't connected` : "A thread that has been deleted"}</p>
                  <TakeOut name="this thread" run={() => takeOut(t)} />
                </li>
              ))}
            </ul>
          </section>
        </div>
        {others.length > 0 && (
          <section aria-labelledby="ws-others-head">
            <h2 id="ws-others-head">Also in {project?.name ?? folderName(ws)}</h2>
            <div className="ws-others">
              {others.map((w) => (
                <button key={w.id} type="button" className="ws-option" onClick={() => openWorkspace(w.id)}>
                  <span className="ws-pick-name">{w.name}</span>
                  <small>{relativeTime(usedAt(w, opened))}</small>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
      {menu && (
        <ContextMenu
          items={[
            { label: "Rename…", run: () => askWorkspace({ kind: "rename", id: ws.id }) },
            { label: "Add threads…", run: () => askWorkspace({ kind: "threads", id: ws.id }) },
            { label: lead ? "Change lead…" : "Start lead…", run: () => askWorkspace({ kind: "lead", id: ws.id }) },
            { label: ws.active === undefined ? "Mark active" : "Clear active mark", run: () => void toggleWorkspaceActive(ws.id) },
            { label: "Ungroup…", destructive: true, separated: true, run: () => askWorkspace({ kind: "ungroup", id: ws.id }) },
          ]}
          {...menu}
          label="Workspace"
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  );
}

/** The project's folder, for one that isn't in the app right now. */
export const folderName = (w: Pick<Workspace, "repo">) => w.repo.split("/").filter(Boolean).pop() ?? w.repo;

function TakeOut({ name, run }: { name: string; run: () => void }) {
  return (
    <button type="button" className="icon-btn" onClick={run} aria-label={`Take ${name} out of the workspace`} title="Take it out of the workspace. The thread stays.">
      ×
    </button>
  );
}
