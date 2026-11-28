import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flash, getState, sortedProjects, useAppState } from "../nebula/store";
import { allCards } from "../nebula/cards";
import { runningLeads } from "../nebula/lead";
import { allLineage, byYou, type Lineage } from "../nebula/lineage";
import { logHandoff, readTraffic, type TrafficEntry } from "../nebula/traffic";
import {
  ageLabel,
  mapDrop,
  mapLayout,
  nextWaiting,
  NEW_TASK,
  starFor,
  talkEdges,
  withPositions,
  type Edge,
  type Positions,
  type Rect,
  type Star,
  type StarState,
} from "../nebula/map";
import { moveThread } from "../nebula/moveThread";
import { stopTurn } from "../nebula/actions";
import { queueNewTask } from "../nebula/batch";
import { kickBatches } from "../nebula/batchRunner";
import { selectAgent } from "./Sidebar";
import { hasLog } from "./TurnStrip";
import { Reader } from "./Reader";
import type { Agent } from "../nebula/types";

const LABEL: Record<StarState, string> = { waiting: "Waiting on you", running: "Working", done: "Done", idle: "Idle" };
const POSITIONS_KEY = "observatory.mapPositions";
/** The traffic log is read this often while the map is open, and not otherwise. */
const TRAFFIC_MS = 5_000;
/** How many of the log's entries the strip lists. */
const STRIP = 20;
/** Past this the map shrinks no further and scrolls instead. */
const MIN_SCALE = 0.5;

type Pending = { type: "handoff"; id: string; to: string } | { type: "stop"; id: string } | { type: "new"; lead: string };

function loadPositions(): Positions {
  try {
    const v = JSON.parse(localStorage.getItem(POSITIONS_KEY) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
function savePositions(p: Positions) {
  try {
    localStorage.setItem(POSITIONS_KEY, JSON.stringify(p));
  } catch {
    // A convenience: stars go back to their places next launch.
  }
}

const entryKey = (e: TrafficEntry) => `${e.at}|${e.from}|${e.to}|${e.kind}`;

/** The window is behind another or hidden: the map holds still (as the plates do, #204). */
function useAsleep(): boolean {
  const [asleep, setAsleep] = useState(() => document.hidden || !document.hasFocus());
  useEffect(() => {
    const check = () => setAsleep(document.hidden || !document.hasFocus());
    window.addEventListener("focus", check);
    window.addEventListener("blur", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("blur", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return asleep;
}

/** S39's log, read every few seconds while the map is open. */
function useTraffic(): { entries: TrafficEntry[]; now: number } {
  const [got, setGot] = useState<{ entries: TrafficEntry[]; now: number }>({ entries: [], now: Date.now() });
  useEffect(() => {
    let live = true;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const entries = await readTraffic(200);
        if (live) setGot({ entries, now: Date.now() });
      } catch {
        // Unreadable this time; the next tick tries again.
      }
    };
    void tick();
    const t = setInterval(() => void tick(), TRAFFIC_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return got;
}

/** Every agent as a star, grouped by project under its lead (S38): who
 *  started whom, who's talking now, and a side panel to read and answer
 *  the one you pick. Threads drag onto another lead to hand off, or onto
 *  the dock to stop; New task drags onto a lead to start one there. */
export function MapView({ onExit, onGrid }: { onExit: () => void; onGrid: () => void }) {
  const state = useAppState();
  const asleep = useAsleep();
  const traffic = useTraffic();
  const projects = useMemo(() => sortedProjects(state), [state]);
  const leads = useMemo(
    () => ({ top: state.prefs.topLead?.agentId ?? null, byProject: runningLeads(allCards(), state.agents, state.projects) }),
    [state.prefs.topLead, state.agents, state.projects],
  );
  const lineage = allLineage();
  const layout = useMemo(() => mapLayout(Object.values(state.agents), state.worktrees, projects, lineage, leads), [state.agents, state.worktrees, projects, lineage, leads]);

  // Stars you've dragged stay put; those of agents gone are forgotten.
  const [saved, setSaved] = useState<Positions>(loadPositions);
  const placed = useMemo(() => withPositions(layout.stars, saved), [layout.stars, saved]);
  const stars = placed.stars;
  const settled = state.loaded && state.link.state === "connected";
  useEffect(() => {
    if (!settled || Object.keys(placed.saved).length === Object.keys(saved).length) return;
    setSaved(placed.saved);
    savePositions(placed.saved);
  }, [settled, placed.saved, saved]);
  const starById = useMemo(() => new Map(stars.map((s) => [s.id, s])), [stars]);

  const [sel, setSel] = useState<string | null>(() => {
    const s = getState().selectedSession;
    const current = s && "Agent" in s ? s.Agent : null;
    if (current && layout.stars.some((x) => x.id === current)) return current;
    return nextWaiting(layout.stars, null) ?? layout.stars[0]?.id ?? null;
  });
  const selected = (sel && starById.get(sel)) || stars[0] || null;
  const [pending, setPending] = useState<Pending | null>(null);
  const [picking, setPicking] = useState(false);
  const [newText, setNewText] = useState("");
  const [hi, setHi] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((msg: string) => {
    setNote(msg);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(""), 2200);
  }, []);
  useEffect(() => () => void (noteTimer.current && clearTimeout(noteTimer.current)), []);

  // ---- fitting the map to the column ----
  const viewport = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const fit = () => {
      const k = Math.min(el.clientWidth / layout.width, el.clientHeight / layout.height, 1);
      setScale(Math.max(MIN_SCALE, Math.floor(k * 100) / 100));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout.width, layout.height]);

  // ---- dragging ----
  const press = useRef<{ id: string; sx: number; sy: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const toMap = useCallback(
    (cx: number, cy: number) => {
      const r = layer.current!.getBoundingClientRect();
      return { x: (cx - r.left) / scale, y: (cy - r.top) / scale };
    },
    [scale],
  );
  const stopRect = useCallback((): Rect => {
    const r = dock.current?.getBoundingClientRect();
    if (!r) return { x: -1e6, y: -1e6, w: 0, h: 0 };
    const a = toMap(r.left - 16, r.top - 16);
    const b = toMap(r.right + 16, r.bottom + 16);
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }, [toMap]);

  const drop = useCallback(
    (id: string, at: { x: number; y: number }) => {
      const d = mapDrop(id, at, stars, stopRect());
      setPicking(false);
      if (d.kind === "none") return say("Drop New task on a lead to start it there");
      if (d.kind === "move") {
        const next = { ...saved, [d.id]: { x: d.x, y: d.y } };
        setSaved(next);
        savePositions(next);
        return;
      }
      if (d.kind === "new") {
        setSel(d.lead);
        return setPending({ type: "new", lead: d.lead });
      }
      setSel(d.id);
      if (d.kind === "stop") {
        const a = getState().agents[d.id];
        if (a?.status !== "running") return say(`${a?.name ?? "It"} isn't working on anything to stop`);
        return setPending({ type: "stop", id: d.id });
      }
      setPending({ type: "handoff", id: d.id, to: d.to });
    },
    [stars, stopRect, saved, say],
  );

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = press.current;
      if (!p || !layer.current) return;
      if (!p.moved && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < 5) return;
      p.moved = true;
      setDrag({ id: p.id, ...toMap(e.clientX, e.clientY) });
    };
    const up = (e: PointerEvent) => {
      const p = press.current;
      press.current = null;
      if (!p?.moved || !layer.current) return;
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      setDrag(null);
      drop(p.id, toMap(e.clientX, e.clientY));
    };
    const cancel = () => {
      press.current = null;
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [toMap, drop]);
  const down = (id: string) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    press.current = { id, sx: e.clientX, sy: e.clientY, moved: false };
  };
  const pos = (id: string) => (drag && drag.id === id ? drag : starById.get(id));
  // While dragging: what letting go here would do.
  const hover = drag ? mapDrop(drag.id, drag, stars, stopRect()) : null;
  const target = hover?.kind === "handoff" ? hover.to : hover?.kind === "new" ? hover.lead : null;
  const overStop = hover?.kind === "stop";
  const draggingThread = !!drag && starById.get(drag.id)?.kind === "thread";

  // ---- the lines ----
  const talk = useMemo(() => talkEdges(traffic.entries, stars, traffic.now), [traffic, stars]);
  const hiEntry = hi ? traffic.entries.find((e) => entryKey(e) === hi) : undefined;
  // A strip entry you clicked lights its line, drawn even once it's faded.
  const hiLine = useMemo(() => (hiEntry ? (talkEdges([{ ...hiEntry, at: traffic.now }], stars, traffic.now)[0] ?? null) : null), [hiEntry, stars, traffic.now]);
  const lines: Edge[] = useMemo(() => {
    const out = [...layout.edges, ...talk];
    if (hiLine && !talk.some((e) => e.from === hiLine.from && e.to === hiLine.to)) out.push({ ...hiLine, live: false });
    return out;
  }, [layout.edges, talk, hiLine]);

  const agents = state.agents;
  const nameOf = (ref: string) => agents[ref]?.name ?? state.projects[ref]?.name ?? starById.get(ref)?.name ?? ref;
  const waitingCount = stars.filter((s) => s.state === "waiting").length;

  // ---- actions ----
  const choose = (id: string) => {
    if (suppressClick.current) return;
    const s = starById.get(id);
    if (picking && selected) {
      if (s?.kind === "lead" && s.project !== selected.project) {
        setPending({ type: "handoff", id: selected.id, to: s.id });
        setPicking(false);
      } else say("Pick a lead in another project");
      return;
    }
    setSel(id);
    setHi(null);
  };
  const cancel = () => {
    setPending(null);
    setPicking(false);
    setNewText("");
  };
  const openInProject = (a: Agent) => {
    onExit();
    selectAgent(a);
  };
  const confirm = async () => {
    const p = pending;
    if (!p) return;
    const s = getState();
    try {
      if (p.type === "handoff") {
        const a = s.agents[p.id];
        const to = starById.get(p.to);
        if (!a || !to?.project) return cancel();
        const fromLead = stars.find((x) => x.kind === "lead" && x.project === starById.get(p.id)?.project && !x.placeholder);
        void logHandoff({ from: fromLead?.id ?? a.id, to: to.placeholder ? to.project : to.id, text: `Handed off "${a.name}"` });
        cancel();
        await moveThread(a, { projectId: to.project, origin: to.placeholder ? byYou() : byYou(to.id) });
      } else if (p.type === "stop") {
        const a = s.agents[p.id];
        cancel();
        if (!a) return;
        await stopTurn(a);
        flash(`Stopped ${a.name}'s turn`);
      } else {
        const lead = starById.get(p.lead);
        const text = newText.trim();
        if (!lead?.project) return cancel();
        if (!text) return say("Say what the task should do");
        queueNewTask({ text, projectId: lead.project, origin: lead.placeholder ? byYou() : byYou(lead.id) }, allCards());
        void kickBatches();
        cancel();
        flash(`Starting “${text.length > 40 ? `${text.slice(0, 40)}…` : text}” in ${s.projects[lead.project]?.name ?? "the project"}`);
      }
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e));
    }
  };

  // ---- the dust: faint stars behind it all, the same every time ----
  const dust = useMemo(() => {
    const n = Math.min(160, Math.round((layout.width * layout.height) / 12_000));
    return Array.from({ length: n }, (_, i) => ({
      x: (i * 197 + 37) % layout.width,
      y: (i * 131 + 53) % layout.height,
      z: i % 3 === 0 ? 2 : 1,
      o: 0.12 + (i % 5) * 0.05,
    }));
  }, [layout.width, layout.height]);

  const selAgent = selected && !selected.placeholder ? agents[selected.id] : undefined;
  const selWt = selAgent ? state.worktrees[selAgent.worktree_id] : undefined;

  return (
    <section className={`map-view${asleep ? " is-asleep" : ""}${drag ? " is-dragging" : ""}`} aria-label="Map">
      <header className="pane-head map-head" data-tauri-drag-region>
        <div className="pane-title" data-tauri-drag-region>
          <h2 className="pane-name">Map</h2>
          <span className="pane-meta map-legend">
            {(["waiting", "running", "done", "idle"] as const).map((k) => (
              <span key={k}>
                <i className={`map-key st-${k}`} aria-hidden />
                {LABEL[k]}
              </span>
            ))}
            <span>
              <i className="map-key-talk" aria-hidden />
              Talking now
            </span>
          </span>
        </div>
        <div className="pane-actions">
          <button
            className="btn map-next"
            onClick={() => {
              const next = nextWaiting(stars, selected?.id ?? null);
              if (!next) return say("Nothing is waiting on you");
              setSel(next);
              setHi(null);
            }}
            title="Select each star waiting on you in turn"
          >
            Next waiting · {waitingCount}
          </button>
          <button className="btn" onClick={onGrid} title="Up to four terminals at once (⌘G)">
            Grid
          </button>
          <button className="btn" onClick={onExit} title="Back to one terminal (⇧⌘G)">
            Single view
          </button>
        </div>
      </header>

      <div className="map-body">
        <div className="map-main">
          <div className="map-viewport" ref={viewport}>
            <div className="map-scroll">
              <div className="map-sizer" style={{ width: layout.width * scale, height: layout.height * scale }}>
                <div ref={layer} className="map-layer" style={{ width: layout.width, height: layout.height, transform: `scale(${scale})` }}>
                  {dust.map((d, i) => (
                    <span key={i} className="map-dust" aria-hidden style={{ left: d.x, top: d.y, width: d.z, height: d.z, opacity: d.o }} />
                  ))}
                  {layout.clusters.map((c) => {
                    const p = pos(c.lead);
                    if (!p) return null;
                    const r = Math.max(c.r, 60);
                    return (
                      <div
                        key={c.project}
                        className={`map-halo${starById.get(c.lead)?.placeholder ? " is-bare" : ""}`}
                        aria-hidden
                        style={{ left: p.x - r, top: p.y - r, width: 2 * r, height: 2 * r }}
                      >
                        <span>{c.name}</span>
                      </div>
                    );
                  })}
                  {lines.map((e) => {
                    const a = pos(e.from);
                    const b = pos(e.to);
                    if (!a || !b) return null;
                    const len = Math.hypot(b.x - a.x, b.y - a.y);
                    const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
                    const lit = e.kind === "talk" && !!hiLine && e.from === hiLine.from && e.to === hiLine.to;
                    const touch = selected && (e.from === selected.id || e.to === selected.id);
                    return (
                      <div
                        key={`${e.kind}:${e.from}>${e.to}`}
                        className={`map-edge is-${e.kind}${touch ? " is-touch" : ""}${lit ? " is-lit" : ""}`}
                        aria-hidden
                        style={{ left: a.x, top: a.y, width: len, transform: `rotate(${deg}deg)`, opacity: e.kind === "talk" ? Math.max(0.25, e.strength) : undefined }}
                      >
                        {e.live && <span className="map-pulse" />}
                      </div>
                    );
                  })}
                  {stars.map((s) => {
                    const p = pos(s.id)!;
                    const big = s.kind === "top" ? 26 : s.kind === "lead" ? 20 : 12;
                    const box = big + 28;
                    const isSel = selected?.id === s.id;
                    const isTarget =
                      target === s.id ||
                      (pending?.type === "handoff" && pending.to === s.id) ||
                      (pending?.type === "new" && pending.lead === s.id) ||
                      (picking && s.kind === "lead" && s.project !== selected?.project);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className={`map-star is-${s.kind} st-${s.state}${s.placeholder ? " is-placeholder" : ""}${isSel ? " is-selected" : ""}${isTarget ? " is-target" : ""}${drag?.id === s.id ? " is-held" : ""}`}
                        aria-label={`${s.name}, ${s.placeholder ? "no lead" : LABEL[s.state]}`}
                        aria-pressed={isSel}
                        onPointerDown={down(s.id)}
                        onClick={() => choose(s.id)}
                        style={{ left: p.x - box / 2, top: p.y - box / 2, width: box, height: box, ["--big" as string]: `${big}px` }}
                      >
                        {s.state === "waiting" && <span className="map-ring" aria-hidden />}
                        <span className="map-dot" aria-hidden />
                        <span className="map-label">{s.name}</span>
                      </button>
                    );
                  })}
                  {drag?.id === NEW_TASK && <div className="map-ghost" aria-hidden style={{ left: drag.x - 8, top: drag.y - 8 }} />}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="map-new"
              onPointerDown={down(NEW_TASK)}
              onClick={() => !suppressClick.current && say("Drag New task onto a lead, or pick a lead and use Start a task here")}
            >
              <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M7 2v10M2 7h10" />
              </svg>
              New task <span>drag onto a lead</span>
            </button>
            <div ref={dock} className={`map-stop${draggingThread ? " is-armed" : ""}${overStop ? " is-over" : ""}`} aria-hidden>
              <svg width="12" height="12" viewBox="0 0 14 14" fill="currentColor">
                <rect x="3" y="3" width="8" height="8" rx="1.5" />
              </svg>
              Drop here to stop
            </div>
            {note && (
              <div className="map-note" role="status">
                {note}
              </div>
            )}
          </div>

          <section className="map-traffic" aria-label="Traffic">
            <div className="map-traffic-head">
              <h3>Traffic</h3>
              <span>asks, answers and handoffs between agents</span>
            </div>
            {traffic.entries.length === 0 ? (
              <p className="map-traffic-empty">Nothing yet. Asks, sends and handoffs between agents show here.</p>
            ) : (
              <ol>
                {traffic.entries
                  .slice(-STRIP)
                  .reverse()
                  .map((e) => {
                    const k = entryKey(e);
                    return (
                      <li key={k}>
                        <button
                          type="button"
                          className={`map-feed${hi === k ? " is-lit" : ""}`}
                          onClick={() => {
                            setHi(k);
                            const from = starFor(e.from, stars, (p) => stars.find((s) => s.kind === "lead" && s.project === p)?.id ?? null);
                            if (from) setSel(from);
                          }}
                        >
                          <span className="map-feed-age">{ageLabel(e.at, traffic.now)}</span>
                          <span className="map-feed-who">
                            {nameOf(e.from)} <span aria-hidden>→</span>
                            <span className="sr-only"> to </span> {nameOf(e.to)}
                          </span>
                          <span className="map-feed-text">{e.text}</span>
                        </button>
                      </li>
                    );
                  })}
              </ol>
            )}
          </section>
        </div>

        <aside className="map-side" aria-label="Selected agent">
          {pending && (
            <PendingBox
              pending={pending}
              name={nameOf}
              starOf={(id) => starById.get(id)}
              newText={newText}
              onNewText={setNewText}
              onConfirm={() => void confirm()}
              onCancel={cancel}
              parentName={(id) => {
                const e = layout.edges.find((x) => x.kind === "tree" && x.to === id);
                return e ? nameOf(e.from) : "its project";
              }}
            />
          )}
          {picking && (
            <div className="map-picking" role="status">
              <span>Click the lead to hand it to.</span>
              <button className="btn btn-sm" onClick={cancel}>
                Cancel
              </button>
            </div>
          )}
          {selected ? (
            <SidePanel
              star={selected}
              agent={selAgent}
              lineage={lineage}
              reportsTo={layout.edges.find((e) => e.kind === "tree" && e.to === selected.id)?.from ?? null}
              name={nameOf}
              projectName={selected.project ? (state.projects[selected.project]?.name ?? "") : ""}
              branch={selWt && !selWt.is_main ? selWt.branch : null}
              onPick={choose}
              onOpen={() => selAgent && openInProject(selAgent)}
              onHandOff={() => {
                setPending(null);
                setPicking(true);
              }}
              onStop={() => {
                setPicking(false);
                setPending({ type: "stop", id: selected.id });
              }}
              onStartHere={() => {
                setPicking(false);
                setPending({ type: "new", lead: selected.id });
              }}
            />
          ) : (
            <p className="map-side-empty">No agents yet. Start a task, or a lead from a project's menu.</p>
          )}
          {selAgent && (
            <div className="map-reader">
              {hasLog(selAgent) ? (
                <Reader
                  key={`${selAgent.id}:${selAgent.session_id}`}
                  agent={selAgent}
                  root={selWt?.path ?? ""}
                  onTerminal={() => openInProject(selAgent)}
                  question={null}
                  onPick={() => {}}
                />
              ) : (
                <p className="map-side-empty">This thread has no log to read here. Open it in the project view to see its terminal.</p>
              )}
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}

function PendingBox({
  pending,
  name,
  starOf,
  parentName,
  newText,
  onNewText,
  onConfirm,
  onCancel,
}: {
  pending: Pending;
  name: (id: string) => string;
  starOf: (id: string) => Star | undefined;
  parentName: (id: string) => string;
  newText: string;
  onNewText: (t: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  let title: string;
  let body: string;
  let yes: string;
  if (pending.type === "handoff") {
    const to = starOf(pending.to);
    const where = to?.placeholder ? to.name : name(pending.to);
    title = to?.placeholder ? `Move “${name(pending.id)}” to ${where}?` : `Hand off “${name(pending.id)}” to ${where}?`;
    body = `The new-task box opens in ${to?.placeholder ? where : "its project"} with a brief of the thread, for you to read over and start${to?.placeholder ? "" : `; the new thread reports to ${where}`}. ${parentName(pending.id)} gets a line in Traffic saying where it went.`;
    yes = to?.placeholder ? "Move" : "Hand off";
  } else if (pending.type === "stop") {
    title = `Stop “${name(pending.id)}”?`;
    body = "Stops the turn under way, as Esc in its terminal. The thread and its worktree stay; you can follow it up any time.";
    yes = "Stop it";
  } else {
    const lead = starOf(pending.lead);
    title = lead?.placeholder ? `Start a task in ${lead.name}?` : `Start a task under ${name(pending.lead)}?`;
    body = lead?.placeholder ? "It gets its own worktree in the project." : `It gets its own worktree in the project and reports to ${name(pending.lead)}.`;
    yes = "Start";
  }
  return (
    <form
      className="map-pending"
      role="alertdialog"
      aria-label={title}
      onSubmit={(e) => {
        e.preventDefault();
        onConfirm();
      }}
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      <div className="map-pending-title">{title}</div>
      <p>{body}</p>
      {pending.type === "new" && (
        <label className="map-pending-field">
          <span>What should it do?</span>
          <input autoFocus value={newText} onChange={(e) => onNewText(e.target.value)} placeholder="Fix the flaky reply card timing test" />
        </label>
      )}
      <div className="map-pending-actions">
        <button type="submit" className="btn btn-primary" autoFocus={pending.type !== "new"} disabled={pending.type === "new" && !newText.trim()}>
          {yes}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function startedByLine(l: Lineage | undefined, name: (id: string) => string): string {
  if (!l) return "you";
  if (l.startedBy === "you") return "you";
  if (l.startedBy === "automation") return `automation ${l.by ?? ""}`.trim();
  if (l.startedBy === "top") return l.by ? `${name(l.by)} (top lead)` : "the top lead";
  if (l.startedBy === "thread") return l.by ? `thread ${name(l.by)}` : "a thread";
  return l.by ? name(l.by) : "a lead";
}

function SidePanel({
  star,
  agent,
  lineage,
  reportsTo,
  name,
  projectName,
  branch,
  onPick,
  onOpen,
  onHandOff,
  onStop,
  onStartHere,
}: {
  star: Star;
  agent: Agent | undefined;
  lineage: Readonly<Record<string, Lineage>>;
  reportsTo: string | null;
  name: (id: string) => string;
  projectName: string;
  branch: string | null;
  onPick: (id: string) => void;
  onOpen: () => void;
  onHandOff: () => void;
  onStop: () => void;
  onStartHere: () => void;
}) {
  const where =
    star.kind === "top"
      ? "All projects · top lead"
      : star.placeholder
        ? "No lead running in this project"
        : `${projectName}${star.kind === "lead" ? " · project lead" : branch ? ` on ${branch}` : " · task thread"}`;
  const started = Object.values(lineage)
    .filter((l) => l.parent === star.id)
    .map((l) => l.id)
    .filter((id) => {
      const a = getState().agents[id];
      return a && !a.archived;
    });
  return (
    <>
      <div className={`map-side-head st-${star.state}${star.placeholder ? " is-placeholder" : ""}`}>
        <span className="map-side-dot" aria-hidden />
        <div className="map-side-name">
          <h3>{star.name}</h3>
          <div>{where}</div>
        </div>
        {!star.placeholder && <span className="map-chip">{LABEL[star.state]}</span>}
      </div>
      {!star.placeholder && (
        <dl className="map-facts">
          <dt>Started by</dt>
          <dd>{star.kind === "thread" ? startedByLine(lineage[star.id], name) : "you"}</dd>
          <dt>Reports to</dt>
          <dd>{reportsTo && !reportsTo.startsWith("project:") ? name(reportsTo) : "you"}</dd>
          <dt>Started</dt>
          <dd>
            {started.length
              ? started.map((id, i) => (
                  <span key={id}>
                    {i > 0 && ", "}
                    <button type="button" className="map-link" onClick={() => onPick(id)}>
                      {name(id)}
                    </button>
                  </span>
                ))
              : "nothing yet"}
          </dd>
        </dl>
      )}
      <div className="map-side-actions">
        {agent && (
          <button className="btn" onClick={onOpen} title="Leave the map and open it">
            Open in project view
          </button>
        )}
        {star.kind === "thread" && (
          <>
            <button className="btn map-btn-talk" onClick={onHandOff} title="Then click the lead in another project to hand it to">
              Hand off…
            </button>
            <button
              className="btn"
              onClick={onStop}
              disabled={agent?.status !== "running"}
              title={agent?.status === "running" ? "Stop the turn under way" : "It isn't working on anything to stop"}
            >
              Stop
            </button>
            <span className="map-hint">or drag it on the map</span>
          </>
        )}
        {star.kind === "lead" && (
          <>
            <button className="btn" onClick={onStartHere}>
              Start a task here
            </button>
            <span className="map-hint">or drag New task onto it</span>
          </>
        )}
      </div>
    </>
  );
}
