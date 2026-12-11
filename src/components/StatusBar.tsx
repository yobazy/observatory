// The status bar along the window's bottom edge, after Orca's: one quiet line
// of what's true right now (spend, threads, the branch, dev servers, keep
// awake, the daemon), each item opening a popover above it. Right-click it to
// pick the items; Settings hides the whole bar.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { reconnectNow } from "../nebula/client";
import { budgetHold, budgetLevel, budgets, topLine } from "../nebula/budgetHold";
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
  untilReset,
  type KeepAwake,
  type LimitWindow,
  type StatusItem,
} from "../nebula/statusBar";
import { setState, threadAgents, useAppState, type State } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { IS_WEB } from "../web/platform";
import { restartToUpdate, useUpdateState } from "../nebula/updates";
import { compact, money, summarize } from "../nebula/usageData";
import { useAwakeHeld } from "../nebula/awake";
import { resetRows } from "../nebula/resets";
import { ContextMenu } from "./Menu";
import { selectAgent } from "./Sidebar";
import { useSidebarPrefs } from "../nebula/sidebarLayout";
import { UncommittedEntry } from "./Uncommitted";
import { IdeasEntry } from "./Ideas";
import { InboxEntry } from "./Inbox";
import { MachinesItem } from "./StatusMachines";
import type { Agent } from "../nebula/types";

export function StatusBar() {
  const state = useAppState();
  const [open, setOpen] = useState<StatusItem | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const shown = new Set(shownItems(state.prefs));
  const river = useSidebarPrefs().layout === "river";
  const items: { id: StatusItem; node: ReactNode }[] = [
    { id: "usage", node: <UsageItem state={state} /> },
    { id: "threads", node: <ThreadsItem state={state} /> },
    { id: "git", node: <GitItem state={state} /> },
    { id: "servers", node: <ServersItem state={state} /> },
    { id: "awake", node: <AwakeItem mode={state.prefs.keepAwake ?? "off"} /> },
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
            <Slot key={i.id} id={i.id} open={open === i.id} onOpen={setOpen}>
              {i.node}
            </Slot>
          ))}
      </div>
      {/* The river sidebar has no room for the count tiles: they live here. */}
      {river && (
        <div className="status-stats">
          <UncommittedEntry />
          <IdeasEntry />
          <InboxEntry />
        </div>
      )}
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
function Slot({ id, open, onOpen, children }: { id: StatusItem; open: boolean; onOpen: (id: StatusItem | null) => void; children: ReactNode }) {
  const at = useRef<HTMLDivElement>(null);
  return (
    <div className="status-slot" ref={at} data-item={id} data-open={open || undefined}>
      <ItemContext.Provider value={{ open, toggle: () => onOpen(open ? null : id), close: () => onOpen(null), anchor: at }}>
        {children}
      </ItemContext.Provider>
    </div>
  );
}

export const ItemContext = createContext<{ open: boolean; toggle: () => void; close: () => void; anchor: RefObject<HTMLDivElement | null> }>({
  open: false,
  toggle: () => {},
  close: () => {},
  anchor: { current: null },
});

/** The readout button and, while open, its popover. */
export function Item({ icon, label, title, tone, children }: { icon: ReactNode; label: ReactNode; title: string; tone?: string; children: ReactNode }) {
  const { open, toggle, close, anchor } = useContext(ItemContext);
  return (
    <>
      <button className={`status-item${tone ? ` is-${tone}` : ""}${open ? " is-open" : ""}`} onClick={toggle} title={title} aria-expanded={open}>
        <span className="status-icon" aria-hidden>
          {icon}
        </span>
        <span className="status-label">{label}</span>
      </button>
      {open && (
        <Popover anchor={anchor} onClose={close}>
          {children}
        </Popover>
      )}
    </>
  );
}

/** Fixed above its item, kept inside the window; Esc or a click elsewhere
 *  closes it. */
function Popover({ anchor, onClose, children }: { anchor: RefObject<HTMLDivElement | null>; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    const a = anchor.current?.getBoundingClientRect();
    const w = box.current?.offsetWidth ?? 0;
    if (a) setLeft(Math.max(8, Math.min(a.left, window.innerWidth - w - 8)));
  }, [anchor]);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", away, true);
    window.addEventListener("keydown", esc);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("keydown", esc);
      window.removeEventListener("blur", onClose);
    };
  }, [anchor, onClose]);
  return (
    <div className="status-pop" ref={box} role="dialog" style={{ left: left ?? 0, visibility: left === null ? "hidden" : undefined }}>
      {children}
    </div>
  );
}

export function PopHead({ children }: { children: ReactNode }) {
  return <h3 className="status-pop-head">{children}</h3>;
}

/* ---------- usage ---------- */

function spend(t: { cost: number; unpricedTokens: number }): string {
  return t.unpricedTokens ? (t.cost ? `${money(t.cost)}+` : "Unpriced") : money(t.cost);
}

/** The providers' own rate-limit windows that say how full they are
 *  (resets.ts), soonest reset first. */
function limitWindows(state: State): LimitWindow[] {
  return resetRows(state.usage?.rateLimits, [], Date.now()).flatMap((r) =>
    r.usedPercent === undefined ? [] : [{ label: r.label, used: r.usedPercent / 100, resetsAt: r.at }],
  );
}

function UsageItem({ state }: { state: State }) {
  const { close } = useContext(ItemContext);
  const today = useMemo(
    () => (state.usage ? summarize(state.usage, state, { days: 1 }).today : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.usage, state.minute],
  );
  const list = useMemo(
    () => budgets(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.usage, state.prefs, state.minute],
  );
  const windows = limitWindows(state);
  const level = budgetLevel(list);
  const hold = budgetHold(list);
  return (
    <Item
      icon={<UsageGlyph />}
      title="Usage today: tokens and what they cost (⌘U opens the full view)"
      label={
        <>
          {today ? `${compact(today.tokens)} · ${spend(today)}` : state.usage ? "No usage today" : "…"}
          {/* The 5h/weekly slot: the tightest window and its reset. */}
          {windows.length > 0 && (
            <span className="status-sub">
              {Math.round(Math.max(...windows.map((w) => w.used)) * 100)}% ·{" "}
              {untilReset(Math.min(...windows.map((w) => w.resetsAt)))}
            </span>
          )}
        </>
      }
    >
      <PopHead>Usage today</PopHead>
      <dl className="status-facts">
        <dt>Tokens</dt>
        <dd>{today ? compact(today.tokens) : "–"}</dd>
        <dt>Cost</dt>
        <dd>{today ? spend(today) : "–"}</dd>
      </dl>
      {list.length > 0 && (
        <ul className="status-meters">
          {list.map((b) => (
            <li key={b.kind} className={b.share >= 1 ? "is-over" : b.share >= 0.8 ? "is-near" : ""}>
              <span>{b.label}</span>
              <span className="status-meter" aria-hidden>
                <span style={{ width: `${Math.min(100, b.share * 100)}%` }} />
              </span>
              <span className="status-num">
                {money(b.spent)} of {money(b.budget)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {windows.length > 0 && (
        <ul className="status-meters">
          {windows.map((w) => (
            <li key={w.label} className={w.used >= 1 ? "is-over" : w.used >= 0.8 ? "is-near" : ""}>
              <span>{w.label}</span>
              <span className="status-meter" aria-hidden>
                <span style={{ width: `${Math.min(100, w.used * 100)}%` }} />
              </span>
              <span className="status-num">resets in {untilReset(w.resetsAt)}</span>
            </li>
          ))}
        </ul>
      )}
      {hold && <p className="status-note">Holding new dispatch tasks until spend is back under budget. {topLine(hold)}</p>}
      {!hold && level === "near" && <p className="status-note">Near a budget.</p>}
      <div className="status-pop-actions">
        <button
          className="btn btn-sm"
          onClick={() => {
            close();
            setState({ view: "usage" });
          }}
        >
          Open Usage <kbd>⌘U</kbd>
        </button>
      </div>
    </Item>
  );
}

/* ---------- threads ---------- */

function ThreadsItem({ state }: { state: State }) {
  const { close } = useContext(ItemContext);
  const agents = threadAgents(state).filter((a) => !a.archived);
  const { working, waiting } = threadCounts(agents);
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
      title="Threads working, and waiting on you"
      label={
        <>
          <span className="status-count">{working}</span> working
          <span className="status-sep">·</span>
          <span className={`status-count${waiting ? " is-waiting" : ""}`}>{waiting}</span> need you
        </>
      }
    >
      <PopHead>Threads</PopHead>
      {rows.length === 0 ? (
        <p className="status-note">Nothing working or waiting.</p>
      ) : (
        <ul className="status-list">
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
          disabled={!waiting}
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
function focusedCheckout(s: State): { name: string; git: GitStatus; isMain: boolean; unpushed: boolean } | null {
  const sel = s.selectedSession;
  const agent = sel && "Agent" in sel ? s.agents[sel.Agent] : undefined;
  const wt = agent
    ? s.worktrees[agent.worktree_id]
    : Object.values(s.worktrees).find((w) => w.project_id === s.selectedProject && w.is_main);
  if (!wt) return null;
  const g = s.git[wt.id];
  if (!g || "error" in g) return null;
  return { name: s.projects[wt.project_id]?.name ?? "", git: g, isMain: wt.is_main, unpushed: neverPushed(g, wt) };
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
          {g.branch ?? "detached"}
          {g.ahead > 0 && <span className="status-sub">↑{g.ahead}</span>}
          {g.behind > 0 && <span className="status-sub">↓{g.behind}</span>}
          {changed > 0 && <span className="status-sub">±{changed}</span>}
        </>
      }
    >
      <PopHead>
        {c.name} on {g.branch ?? "a detached HEAD"}
      </PopHead>
      <dl className="status-facts">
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
    <Item icon={<ServerGlyph />} title="Dev servers your threads and run terminals are serving" label={<><span className="status-count">{list.length}</span> {list.length === 1 ? "server" : "servers"}</>}>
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
  const update = useUpdateState();
  const hold = useMemo(
    () => budgetHold(budgets(state)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.usage, state.prefs, state.minute],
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

function UsageGlyph() {
  return (
    <svg {...G}>
      <path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" />
    </svg>
  );
}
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
