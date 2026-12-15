// The inspector: a panel on the right of the main pane with the open
// thread's Changes, Files, PR, Servers, Plan and Details under where it runs
// (machine, repo, branch), so its work can be read beside its reply. ⌥⌘I or the top band's toggle opens it; each window remembers
// whether it's open, its width and its tab (inspectorStore.ts). In a narrow
// window it lies over the conversation, and on the phone it's a sheet from
// the bottom.
import { useEffect, useRef } from "react";
import { usePresence } from "./usePresence";
import { getState, setState, useAppState, worktreeAgents, worktreeTerminals } from "../nebula/store";
import { changedFiles, type GitStatus } from "../nebula/git";
import { openReview } from "../nebula/diff";
import { fitInspector, INSPECTOR_WIDTH, unseenCount, type ChangeState, type InspectorTab } from "../nebula/inspector";
import { getInspector, setInspector, showInspectorTab, toggleInspector, useInspector } from "../nebula/inspectorStore";
import type { Agent, Worktree } from "../nebula/types";
import { Resizer } from "./Resizer";
import { FileTree } from "./FileTree";
import { InspectorChanges } from "./InspectorChanges";
import { InspectorPr, InspectorServers } from "./InspectorTabs";
import { InspectorDetails, InspectorPlan, InspectorWhere } from "./InspectorThread";
import { selectAgent } from "./Sidebar";
import { Empty } from "./Marks";

const TAB_LABEL: Record<InspectorTab, string> = {
  changes: "Changes",
  files: "Files",
  pr: "PR",
  servers: "Servers",
  plan: "Plan",
  details: "Details",
};

/** Whether a panel is on screen to show changes in (the main pane shows one
 *  thread, not the grid or the map). */
let hosts = 0;

/** What the inspector is about: the open thread's checkout, else the open
 *  project's main one. */
function useTarget(): { worktree: Worktree | undefined; agent: Agent | undefined } {
  const s = useAppState();
  const sel = s.selectedSession;
  const agent = sel && "Agent" in sel ? s.agents[sel.Agent] : undefined;
  const tab = sel && "Terminal" in sel ? s.terminals[sel.Terminal] : undefined;
  const id = (agent ?? tab)?.worktree_id;
  if (id) return { worktree: s.worktrees[id], agent };
  const main = Object.values(s.worktrees).find((w) => w.project_id === s.selectedProject && w.is_main);
  return { worktree: main, agent: undefined };
}

/** Put a thread on `worktreeId`'s branch in the main pane, if one isn't
 *  already: its first agent, else a shell. False when it has neither. */
function showThreadOn(worktreeId: string): boolean {
  const s = getState();
  const sel = s.selectedSession;
  const onIt = sel && ("Agent" in sel ? s.agents[sel.Agent] : s.terminals[sel.Terminal])?.worktree_id === worktreeId;
  if (!onIt) {
    const agent = worktreeAgents(s, worktreeId)[0];
    const shell = worktreeTerminals(s, worktreeId)[0];
    if (agent) selectAgent(agent);
    else if (shell) setState({ selectedSession: { Terminal: shell.id } });
    else return false;
  }
  if (s.view !== "sessions") setState({ view: "sessions" });
  return true;
}

/** The sidebar's "N files changed · Review": the panel on Changes, for a
 *  thread on that branch. With no thread there, or no panel on screen, the
 *  full review instead. */
export function showChanges(worktreeId: string) {
  if (!hosts || !showThreadOn(worktreeId)) return openReview(worktreeId);
  showInspectorTab("changes");
}

/** The PR line's "N unresolved": the panel on PR, where the threads are
 *  read in full and picked for the agent. False with no thread to show it
 *  beside. */
export function showPrPanel(worktreeId: string): boolean {
  if (!showThreadOn(worktreeId)) return false;
  showInspectorTab("pr");
  return true;
}

/** Whether the open panel takes its own room beside the conversation in a
 *  pane `paneWidth` wide, rather than lying over it. */
export function useInspectorBeside(paneWidth: number, windowWidth: number, shown: boolean): boolean {
  const { open, width } = useInspector();
  return open && shown && !fitInspector(width, paneWidth, windowWidth).overlay;
}

/** The panel, where the main pane has room for it, sized to fit. Mounted
 *  whenever the pane shows one thread, so `showChanges` knows it's there. */
export function InspectorHost({ paneWidth, windowWidth, phone }: { paneWidth: number; windowWidth: number; phone: boolean }) {
  const prefs = useInspector();
  const { worktree, agent } = useTarget();
  useEffect(() => {
    hosts++;
    return () => void hosts--;
  }, []);
  // Over the conversation it slides back out as it closes (usePresence).
  const fit = fitInspector(prefs.width, paneWidth, windowWidth);
  const mode = phone ? "sheet" : fit.overlay ? "over" : "beside";
  const presence = usePresence(prefs.open && mode === "over");
  if (!prefs.open && !presence.mounted) return null;
  return (
    <Inspector
      key={worktree?.id ?? "none"}
      presence={prefs.open ? "open" : "closing"}
      worktree={worktree}
      agent={agent}
      tab={prefs.tab}
      mode={mode}
      width={fit.width}
      maxWidth={fit.max}
    />
  );
}

function Inspector({
  worktree,
  agent,
  tab,
  mode,
  width,
  maxWidth,
  presence,
}: {
  presence: "open" | "closing";
  worktree: Worktree | undefined;
  agent: Agent | undefined;
  tab: InspectorTab;
  mode: "beside" | "over" | "sheet";
  width: number;
  maxWidth: number;
}) {
  const state = useAppState();
  const git = worktree ? state.git[worktree.id] : undefined;
  const files = git && !("error" in git) ? changedFiles(git) : 0;
  const close = () => setInspector({ open: false });
  // A narrow panel scrolls its tabs: the one it's on stays in view.
  const tabs = useRef<HTMLElement>(null);
  useEffect(() => tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }), [tab]);

  return (
    <>
      {mode === "sheet" && <button className="insp-scrim" aria-label="Close the inspector" onClick={close} />}
      <aside
        className={`inspector is-${mode}`}
        data-state={presence}
        inert={presence === "closing" || undefined}
        style={mode === "sheet" ? undefined : { width }}
        aria-label="Inspector"
        tabIndex={-1}
        onKeyDown={(e) => {
          // Over the conversation, Esc in it closes it; never from the
          // terminal, where Esc is the agent's.
          if (e.key !== "Escape" || mode === "beside" || e.defaultPrevented) return;
          e.preventDefault();
          close();
        }}
      >
        <header className="insp-head top-band" data-tauri-drag-region>
          <nav ref={tabs} className="insp-tabs" role="tablist" aria-label="Inspector">
            {(Object.keys(TAB_LABEL) as InspectorTab[]).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                className={`band-tab${tab === t ? " is-on" : ""}`}
                onClick={() => setInspector({ tab: t })}
                title={t === "files" ? "The checkout's files (⇧⌘E)" : undefined}
              >
                {TAB_LABEL[t]}
                {t === "changes" && files > 0 && <span className="insp-tab-count">{files}</span>}
              </button>
            ))}
          </nav>
          <button className="icon-btn insp-close" onClick={close} aria-label="Close the inspector" title="Close (⌥⌘I)">
            ×
          </button>
        </header>
        {worktree && <InspectorWhere worktree={worktree} />}
        <div className="insp-body" role="tabpanel" aria-label={TAB_LABEL[tab]}>
          {!worktree ? (
            <Empty className="insp-empty" line="No thread open" title="Open a thread to see its changes, files, pull request, servers, plan and details here." />
          ) : tab === "changes" ? (
            <InspectorChanges worktree={worktree} agent={agent} />
          ) : tab === "files" ? (
            // Over the conversation or as the phone's sheet, it would cover the file it opens.
            <FileTree onOpened={mode === "beside" ? undefined : close} />
          ) : tab === "pr" ? (
            <InspectorPr worktree={worktree} />
          ) : tab === "plan" ? (
            <InspectorPlan agent={agent} />
          ) : tab === "details" ? (
            <InspectorDetails agent={agent} />
          ) : (
            <InspectorServers worktree={worktree} agent={agent} />
          )}
        </div>
        {mode !== "sheet" && (
          <Resizer
            spec={{ key: "inspector", label: "Resize the inspector", initial: INSPECTOR_WIDTH.initial, min: INSPECTOR_WIDTH.min, max: maxWidth }}
            width={width}
            edge="left"
            onWidth={(w) => setInspector({ width: Math.round(Math.max(INSPECTOR_WIDTH.min, Math.min(maxWidth, w))) })}
          />
        )}
      </aside>
    </>
  );
}

// ---- the band's toggle, and its count ----

/** Each checkout's changes as last seen in this window: when the panel was
 *  open on it, or when it was first shown. */
const seen = new Map<string, ChangeState>();

const changeState = (g: GitStatus, wt: Worktree): ChangeState => ({
  head: g.head,
  files: changedFiles(g),
  insertions: g.insertions,
  deletions: g.deletions,
  commits: wt.is_main ? null : (g.baseAhead ?? 0),
});

/** At the top band's right end: opens and closes the panel (⌥⌘I). Closed,
 *  it counts what the thread's last turn changed, rather than opening by
 *  itself. */
export function InspectorToggle() {
  const state = useAppState();
  const prefs = useInspector();
  const { worktree, agent } = useTarget();
  const git = worktree ? state.git[worktree.id] : undefined;
  const now = worktree && git && !("error" in git) ? changeState(git, worktree) : null;
  const turnOver = !agent || (agent.status !== "running" && agent.status !== "fresh");
  useEffect(() => {
    if (!worktree || !now) return;
    if (prefs.open || !seen.has(worktree.id)) seen.set(worktree.id, now);
  });
  const count = !prefs.open && worktree && now ? unseenCount(seen.get(worktree.id), now, turnOver) : 0;
  const what = count ? (now!.files > 0 ? `${count} ${count === 1 ? "file" : "files"} changed` : `${count} new ${count === 1 ? "commit" : "commits"}`) : "";
  const label = `${prefs.open ? "Hide" : "Show"} the inspector: changes, files, PR, servers, plan and details (⌥⌘I)${what ? `. ${what} since you last looked` : ""}`;
  return (
    <button
      className={`icon-btn insp-toggle${prefs.open ? " is-on" : ""}`}
      aria-pressed={prefs.open}
      aria-label={label}
      title={label}
      onClick={() => {
        // A count means changes: open where they are.
        if (!getInspector().open && count) setInspector({ open: true, tab: "changes" });
        else toggleInspector();
      }}
    >
      <InspectorGlyph />
      {count > 0 && <span className="insp-badge">{count > 99 ? "99+" : count}</span>}
    </button>
  );
}

function InspectorGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10 3v10" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}
