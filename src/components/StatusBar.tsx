// The status bar along the window's bottom edge, after Orca's: one quiet line
// of what's true right now (the plans' limits, threads, the branch, dev
// servers, keep awake, each machine's load, the daemon), each item opening a popover above it.
// Right-click it to pick the items; Settings hides the whole bar.
import { headName } from "../nebula/copies";
import { useWaitingNow } from "../nebula/laterStore";
import { oneEach } from "../nebula/itemsNow";
import { useContext, useRef, useState, type ReactNode } from "react";
import { reconnectNow } from "../nebula/client";
import { useBudgets } from "../nebula/budget";
import { budgetHold, topLine } from "../nebula/budgetHold";
import { changedFiles, neverPushed, type GitStatus } from "../nebula/git";
import { openOutside } from "../nebula/links";
import { liveUrls, portOf } from "../nebula/serving";
import { STATUS_LABEL } from "../nebula/status";
import { AgentDot } from "./StatusDot";
import {
  STATUS_ITEMS,
  shownItems,
  threadCounts,
  toggleItem,
  type KeepAwake,
  type StatusItem,
} from "../nebula/statusBar";
import { setState, threadAgents, useAppState, type State } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { IS_WEB } from "../web/platform";
import { downloadUpdate, restartToUpdate, useUpdateOffer } from "../nebula/updates";
import { useAwakeHeld } from "../nebula/awake";
import { ContextMenu } from "./Menu";
import { selectAgent } from "./Sidebar";
import { UncommittedEntry } from "./Uncommitted";
import { IdeasEntry } from "./Ideas";
import { InboxEntry } from "./Inbox";
import { Item, ItemContext, PopHead } from "./StatusParts";
import { UsageItem } from "./StatusLimits";
import { useLimitsPolling } from "../nebula/limitsLoad";
import { LoadItem } from "./StatusLoad";
import { MachinesItem } from "./StatusMachines";
import type { Agent } from "../nebula/types";
import { RollingNumber } from "./RollingNumber";
import { usePipelineFailures } from "../nebula/pipelineFailuresLoad";
import { editorUrl } from "../nebula/n8n";
import { timesWords } from "../nebula/pipelineFailures";
import { ToneMark } from "./Marks";

export function StatusBar() {
  const state = useAppState();
  const [open, setOpen] = useState<StatusItem | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const shown = new Set(shownItems(state.prefs));
  useLimitsPolling();
  const items: { id: StatusItem; node: ReactNode }[] = [
    { id: "usage", node: <UsageItem state={state} /> },
    { id: "threads", node: <ThreadsItem state={state} /> },
    { id: "git", node: <GitItem state={state} /> },
    { id: "servers", node: <ServersItem state={state} /> },
    { id: "awake", node: <AwakeItem mode={state.prefs.keepAwake ?? "off"} /> },
    { id: "load", node: <LoadItem /> },
    { id: "machines", node: <MachinesItem /> },
    { id: "nebula", node: <NebulaItem state={state} /> },
  ];
  return (
    <footer
      className="status-bar"
      aria-label="Status"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <div className="status-strip">
        {items
          .filter((i) => shown.has(i.id) && !(IS_WEB && i.id === "awake"))
          .map((i) => (
            <Slot key={i.id} id={i.id} open={open === i.id} other={open !== null && open !== i.id} onOpen={setOpen}>
              {i.node}
            </Slot>
          ))}
      </div>
      {/* Their counts; the rail has their pages. */}
      <div className="status-stats">
        <UncommittedEntry />
        <IdeasEntry />
        <InboxEntry />
      </div>
      <Attention state={state} />
      {menu && (
        <ContextMenu
          label="Status bar items"
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            ...STATUS_ITEMS.map((i) => ({
              label: i.label,
              checked: shown.has(i.id),
              run: () => void savePrefs({ ...state.prefs, statusBarHidden: toggleItem(state.prefs, i.id) }),
            })),
            { label: "Hide status bar", separated: true, run: () => void savePrefs({ ...state.prefs, statusBar: false }) },
          ]}
        />
      )}
    </footer>
  );
}

/** One item: its readout is a button, its popover opens above it. The
 *  readout and the popover come from the item's own component, as a pair. */
function Slot({ id, open, other, onOpen, children }: { id: StatusItem; open: boolean; other: boolean; onOpen: (id: StatusItem | null) => void; children: ReactNode }) {
  const at = useRef<HTMLDivElement>(null);
  return (
    <div className="status-slot" ref={at} data-item={id} data-open={open || undefined}>
      <ItemContext.Provider value={{ open, other, toggle: () => onOpen(open ? null : id), close: () => onOpen(null), anchor: at }}>
        {children}
      </ItemContext.Provider>
    </div>
  );
}

/* ---------- threads ---------- */

function ThreadsItem({ state }: { state: State }) {
  const { close } = useContext(ItemContext);
  const agents = oneEach(state, threadAgents(state).filter((a) => !a.archived));
  const { working, waiting } = threadCounts(agents);
  // Failing n8n pipelines need you too (S146).
  const pipes = usePipelineFailures();
  const failing = pipes.rows.length;
  const decisions = useWaitingNow().now?.length ?? 0;
  const rows = agents
    .filter((a) => a.status === "needs_feedback" || a.status === "running")
    .sort((a, b) => (a.status === b.status ? b.status_changed_at - a.status_changed_at : a.status === "needs_feedback" ? -1 : 1))
    .slice(0, 8);
  const go = (a: Agent) => {
    close();
    setState({ view: "sessions" });
    selectAgent(a);
  };
  return (
    <Item
      icon={<ThreadsGlyph />}
      title="Threads working, threads stopped at a prompt in their terminal, and pipelines failing"
      label={
        <>
          <RollingNumber fade className={`status-count${working ? "" : " is-zero"}`} value={working} /> working
          {/* Only when there are some: "0" beside Decisions' count read as nothing waiting. */}
          {waiting > 0 && (
            <>
              <span className="status-sep">·</span>
              <RollingNumber fade className="status-count is-waiting" value={waiting} /> at a prompt
            </>
          )}
          {failing > 0 && (
            <>
              <span className="status-sep">·</span>
              <RollingNumber fade className="status-count is-waiting" value={failing} /> failing
            </>
          )}
        </>
      }
    >
      <PopHead>Threads</PopHead>
      {rows.length === 0 && !failing ? (
        <p className="status-note">Nothing working or at a prompt.</p>
      ) : (
        <ul className="status-list">
          {pipes.rows.map((f) => (
            <li key={`pipe-${f.workflowId}`}>
              <button
                className="status-row"
                title="Open this run in n8n's editor"
                onClick={() => {
                  close();
                  openOutside(editorUrl(pipes.base, f.workflowId, f.latestId));
                }}
              >
                <ToneMark tone="bad" />
                <span className="status-row-name">{f.name}</span>
                <span className="status-row-meta">Pipeline {timesWords(f)}</span>
              </button>
            </li>
          ))}
          {rows.map((a) => (
            <li key={a.id}>
              <button className="status-row" onClick={() => go(a)}>
                <AgentDot agent={a} />
                <span className="status-row-name">{a.name}</span>
                <span className="status-row-meta">{STATUS_LABEL[a.status]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="status-pop-actions">
        <button
          className="btn btn-sm"
          disabled={!waiting && !decisions}
          onClick={() => {
            close();
            setState({ view: "inbox" });
          }}
        >
          Open Decisions <kbd>⌥⌘J</kbd>
        </button>
      </div>
    </Item>
  );
}

/* ---------- git ---------- */

/** The checkout in focus: the open thread's, else the project's main one. */
function focusedCheckout(s: State): { name: string; on: string; git: GitStatus; isMain: boolean; unpushed: boolean } | null {
  const sel = s.selectedSession;
  const agent = sel && "Agent" in sel ? s.agents[sel.Agent] : undefined;
  const wt = agent
    ? s.worktrees[agent.worktree_id]
    : Object.values(s.worktrees).find((w) => w.project_id === s.selectedProject && w.is_main);
  if (!wt) return null;
  const g = s.git[wt.id];
  if (!g || "error" in g) return null;
  return { name: s.projects[wt.project_id]?.name ?? "", on: headName(wt, g), git: g, isMain: wt.is_main, unpushed: neverPushed(g, wt) };
}

function GitItem({ state }: { state: State }) {
  const c = focusedCheckout(state);
  if (!c) return null;
  const { git: g } = c;
  const changed = changedFiles(g);
  return (
    <Item
      icon={<BranchGlyph />}
      title="The branch in focus"
      label={
        <>
          {c.on}
          {g.ahead > 0 && <span className="status-sub">↑{g.ahead}</span>}
          {g.behind > 0 && <span className="status-sub">↓{g.behind}</span>}
          {changed > 0 && <span className="status-sub">±{changed}</span>}
        </>
      }
    >
      <PopHead>
        {c.name}{g.branch ? ` on ${g.branch}` : `: ${c.on}`}
      </PopHead>
      <dl className="status-facts">
        {!g.branch && g.head && (
          <>
            <dt>Commit, on no branch</dt>
            <dd>{g.head.slice(0, 7)}</dd>
          </>
        )}
        <dt>Upstream</dt>
        <dd>{g.upstreamGone ? "deleted on the remote" : (g.upstream ?? (c.unpushed ? "never pushed" : "none"))}</dd>
        <dt>Ahead / behind</dt>
        <dd>
          {g.ahead} / {g.behind}
        </dd>
        {g.baseAhead !== null && !c.isMain && (
          <>
            <dt>Commits on branch</dt>
            <dd>{g.baseAhead}</dd>
          </>
        )}
        <dt>Changed files</dt>
        <dd>
          {changed}
          {changed > 0 && (
            <span className="status-diff">
              {" "}
              <span className="is-add">+{g.insertions}</span> <span className="is-del">−{g.deletions}</span>
            </span>
          )}
        </dd>
        {g.lastCommit && (
          <>
            <dt>Last commit</dt>
            <dd className="status-wrap">{g.lastCommit.subject}</dd>
          </>
        )}
      </dl>
    </Item>
  );
}

/* ---------- dev servers ---------- */

function servers(s: State): { url: string; who: string }[] {
  const out: { url: string; who: string }[] = [];
  const seen = new Set<string>();
  // Another machine's are opened at its host: say which, as :5173 is on both.
  const on = (id: string, who: string) => (s.machineOf[id] ? `${who} · ${s.machineOf[id]}` : who);
  for (const a of threadAgents(s)) {
    if (a.archived) continue;
    for (const url of liveUrls(s, a.id)) if (!seen.has(url)) seen.add(url), out.push({ url, who: on(a.id, a.name) });
  }
  for (const [id, url] of Object.entries(s.runUrls)) {
    if (!seen.has(url)) seen.add(url), out.push({ url, who: on(id, s.terminals[id]?.name ?? "Run") });
  }
  return out;
}

function ServersItem({ state }: { state: State }) {
  const list = servers(state);
  return (
    <Item icon={<ServerGlyph />} tone={list.length ? undefined : "zero"} title="Dev servers your threads and run terminals are serving" label={<><RollingNumber fade className="status-count" value={list.length} /> {list.length === 1 ? "server" : "servers"}</>}>
      <PopHead>Dev servers</PopHead>
      {list.length === 0 ? (
        <p className="status-note">Nothing serving. Addresses a thread prints show up here while they answer.</p>
      ) : (
        <ul className="status-list">
          {list.map((r) => (
            <li key={r.url} className="status-row is-static">
              <span className="status-dot is-running" aria-hidden />
              <span className="status-row-name">:{portOf(r.url)}</span>
              <span className="status-row-meta">{r.who}</span>
              <button className="btn btn-sm" onClick={() => openOutside(r.url)} title={r.url}>
                Open
              </button>
            </li>
          ))}
        </ul>
      )}
    </Item>
  );
}

/* ---------- keep awake ---------- */

const AWAKE: { id: KeepAwake; label: string; hint: string }[] = [
  { id: "off", label: "Off", hint: "The Mac sleeps as usual." },
  { id: "auto", label: "Auto", hint: "Awake while any thread is working." },
  { id: "on", label: "On", hint: "Awake until you turn it off." },
];

function AwakeItem({ mode }: { mode: KeepAwake }) {
  const state = useAppState();
  const held = useAwakeHeld();
  return (
    <Item
      icon={<CupGlyph full={held} />}
      tone={held ? "on" : undefined}
      title="Keep the Mac awake while agents work (caffeinate)"
      label={mode === "off" ? "Sleep" : mode === "auto" ? (held ? "Awake · auto" : "Auto") : "Awake"}
    >
      <PopHead>Keep awake</PopHead>
      <div className="segmented segmented-sm" role="radiogroup" aria-label="Keep awake">
        {AWAKE.map((m) => (
          <button
            key={m.id}
            role="radio"
            aria-checked={mode === m.id}
            className={mode === m.id ? "is-on" : ""}
            onClick={() => void savePrefs({ ...state.prefs, keepAwake: m.id })}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="status-note">
        {AWAKE.find((m) => m.id === mode)?.hint} {held ? "Holding it awake now." : ""}
      </p>
    </Item>
  );
}

/* ---------- nebula ---------- */

function NebulaItem({ state }: { state: State }) {
  const link = state.link;
  const tone = link.state === "connected" ? "ok" : link.state === "connecting" ? "busy" : "bad";
  const label = link.state === "connected" ? "nebula" : link.state === "connecting" ? "Connecting" : "Reconnecting";
  return (
    <Item icon={<span className={`status-link is-${tone}`} />} title="The nebula daemon" label={label}>
      <PopHead>nebula</PopHead>
      <p className="status-note">
        {link.state === "connected"
          ? `Connected to the daemon${link.daemonPid ? ` (pid ${link.daemonPid})` : ""}.`
          : link.state === "connecting"
            ? "Connecting to the daemon…"
            : `Not connected: ${link.reason}. Trying again every few seconds.`}
      </p>
      {link.state !== "connected" && (
        <div className="status-pop-actions">
          <button className="btn btn-sm" onClick={reconnectNow}>
            Reconnect now
          </button>
        </div>
      )}
    </Item>
  );
}

/* ---------- attention ---------- */

/** Pinned right, and only there when something needs doing. */
function Attention({ state }: { state: State }) {
  const update = useUpdateOffer();
  const hold = budgetHold(useBudgets(state));
  if (update.kind === "available")
    return (
      <button className="status-attention" onClick={() => void downloadUpdate()} title="Downloads it, then restarts. Your agents keep running.">
        Update to {update.version}
      </button>
    );
  if (update.kind === "downloading")
    return (
      <span className="status-attention" role="status">
        Downloading {update.version}
        {update.percent != null ? ` · ${update.percent}%` : "…"}
      </span>
    );
  if (update.kind === "preparing")
    return (
      <span className="status-attention" role="status">
        Preparing your update…
      </span>
    );
  if (update.kind === "ready")
    return (
      <button className="status-attention" onClick={() => void restartToUpdate()} title="Your agents keep running while the app restarts.">
        Restart to update to {update.version}
      </button>
    );
  if (hold)
    return (
      <button className="status-attention is-warn" onClick={() => setState({ view: "usage" })} title={topLine(hold)}>
        Over {hold.kind} budget · holding new tasks
      </button>
    );
  return null;
}

/* ---------- glyphs (12px) ---------- */

const G = { width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function ThreadsGlyph() {
  return (
    <svg {...G}>
      <path d="M3 4.5h10M3 8h10M3 11.5h6" />
    </svg>
  );
}
function BranchGlyph() {
  return (
    <svg {...G}>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5v6M11.5 7c0 2.5-3 2.5-6.5 4.2" />
    </svg>
  );
}
function ServerGlyph() {
  return (
    <svg {...G}>
      <rect x="2.5" y="3" width="11" height="4" rx="1" />
      <rect x="2.5" y="9" width="11" height="4" rx="1" />
      <path d="M5 5h.01M5 11h.01" />
    </svg>
  );
}
function CupGlyph({ full }: { full: boolean }) {
  return (
    <svg {...G}>
      <path d="M3 6.5h8v3.5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z" fill={full ? "currentColor" : "none"} />
      <path d="M11 7.5h1a1.5 1.5 0 0 1 0 3h-1M5.5 2.5v1.5M8.5 2.5v1.5" />
    </svg>
  );
}
