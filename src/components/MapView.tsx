import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flash, getState, sortedProjects, useAppState } from "../nebula/store";
import { allCards } from "../nebula/cards";
import { runningLeads } from "../nebula/lead";
import { allLineage, byYou } from "../nebula/lineage";
import { logHandoff, readTraffic, type TrafficEntry } from "../nebula/traffic";
import {
  ageLabel,
  fitView,
  labelScale,
  layoutToFit,
  toMapPoint,
  toMapRect,
  zoomAt,
  type View,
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
} from "../nebula/map";
import { moveThread } from "../nebula/moveThread";
import { stopTurn } from "../nebula/actions";
import { queueNewTask } from "../nebula/batch";
import { kickBatches } from "../nebula/batchRunner";
import { selectAgent } from "./Sidebar";
import { hasLog } from "./TurnStrip";
import { Reader } from "./reader/Reader";
import { cardAt, edgeBox, HoverCard, useAsleep, useOrbit, useReducedMotion } from "./MapOrbit";
import { LABEL, SidePanel, startedByLine, whereLine } from "./MapSide";
import type { Agent } from "../nebula/types";
import { Empty, newTask } from "./Marks";

const POSITIONS_KEY = "observatory.mapPositions";
/** The traffic log is read this often while the map is open, and not otherwise. */
const TRAFFIC_MS = 5_000;
/** How many of the log's entries the strip lists. */
const STRIP = 20;
/** Zoomed out past this, thread names show only for the selected, waiting
 *  or hovered ones, so the names that show can be read. */
const QUIET_BELOW = 0.7;
/** Room the fit keeps above and below the map, for New task, the stop dock and the zoom buttons. */
const OVERLAY_ROOM = 54;
/** The press that pans the map rather than dragging a star. */
const PAN = "__pan";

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
  const reduced = useReducedMotion();
  const traffic = useTraffic();
  const projects = useMemo(() => sortedProjects(state), [state]);
  const leads = useMemo(
    () => ({ top: state.prefs.topLead?.agentId ?? null, byProject: runningLeads(allCards(), state.agents, state.projects) }),
    [state.prefs.topLead, state.agents, state.projects],
  );
  const lineage = allLineage();
  // The viewport's size, measured: the layout's rows are picked to fill it.
  const viewport = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const measure = () => {
      // Rounded, so a pixel's jitter doesn't lay the map out again.
      const w = Math.round(el.clientWidth / 8) * 8;
      const h = Math.round(el.clientHeight / 8) * 8;
      setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = useMemo(
    () =>
      layoutToFit(
        (rowWidth, minRadius) => mapLayout(Object.values(state.agents), state.worktrees, projects, lineage, leads, { rowWidth, minRadius }),
        box.w,
        box.h - 2 * OVERLAY_ROOM,
      ),
    [state.agents, state.worktrees, projects, lineage, leads, box.w, box.h],
  );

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

  // ---- the camera: fitted to the viewport until you zoom or pan ----
  const layer = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const [view, setViewState] = useState<View>({ k: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  const fitted = useRef(true);
  const setView = useCallback((v: View, fit = false) => {
    fitted.current = fit;
    viewRef.current = v;
    setViewState(v);
  }, []);
  const fit = useCallback(() => {
    if (box.w && box.h) setView(fitView(layout.width, layout.height, box.w, box.h, 12, OVERLAY_ROOM), true);
  }, [box.w, box.h, layout.width, layout.height, setView]);
  useEffect(() => {
    if (fitted.current) fit();
  }, [fit]);
  /** A viewport-relative point for a client point. */
  const local = (cx: number, cy: number) => {
    const r = viewport.current!.getBoundingClientRect();
    return { x: cx - r.left, y: cy - r.top };
  };
  const toMap = useCallback((cx: number, cy: number) => {
    const p = local(cx, cy);
    return toMapPoint(viewRef.current, p.x, p.y);
  }, []);
  const stopRect = useCallback((): Rect => {
    const d = dock.current?.getBoundingClientRect();
    if (!d || !viewport.current) return { x: -1e6, y: -1e6, w: 0, h: 0 };
    const at = local(d.left - 16, d.top - 16);
    return toMapRect(viewRef.current, { x: at.x, y: at.y, w: d.width + 32, h: d.height + 32 });
  }, []);
  const zoomBy = (factor: number, at?: { x: number; y: number }) => setView(zoomAt(viewRef.current, factor, at?.x ?? box.w / 2, at?.y ?? box.h / 2));

  // ⌘-scroll or a pinch zooms about the pointer; a plain scroll pans.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const p = local(e.clientX, e.clientY);
        setView(zoomAt(viewRef.current, Math.exp(-e.deltaY * 0.01), p.x, p.y));
      } else {
        const v = viewRef.current;
        setView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
      }
    };
    // WebKit's own pinch events (the app's webview).
    let pinch: { v: View; at: { x: number; y: number } } | null = null;
    const gStart = (e: Event) => {
      e.preventDefault();
      const g = e as unknown as { clientX: number; clientY: number };
      pinch = { v: viewRef.current, at: local(g.clientX, g.clientY) };
    };
    const gChange = (e: Event) => {
      e.preventDefault();
      if (pinch) setView(zoomAt(pinch.v, (e as unknown as { scale: number }).scale, pinch.at.x, pinch.at.y));
    };
    const gEnd = () => (pinch = null);
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", gStart);
    el.addEventListener("gesturechange", gChange);
    el.addEventListener("gestureend", gEnd);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", gStart);
      el.removeEventListener("gesturechange", gChange);
      el.removeEventListener("gestureend", gEnd);
    };
  }, [setView]);

  // ---- dragging: a star, New task, or the sky itself to pan ----
  const press = useRef<{ id: string; sx: number; sy: number; moved: boolean; from: View } | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [panning, setPanning] = useState(false);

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
      if (p.id === PAN) {
        setPanning(true);
        return setView({ ...p.from, x: p.from.x + e.clientX - p.sx, y: p.from.y + e.clientY - p.sy });
      }
      setDrag({ id: p.id, ...toMap(e.clientX, e.clientY) });
    };
    const up = (e: PointerEvent) => {
      const p = press.current;
      press.current = null;
      if (!p?.moved || !layer.current) return;
      if (p.id === PAN) return setPanning(false);
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      setDrag(null);
      drop(p.id, toMap(e.clientX, e.clientY));
    };
    const cancel = () => {
      press.current = null;
      setDrag(null);
      setPanning(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [toMap, drop, setView]);
  const down = (id: string) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    press.current = { id, sx: e.clientX, sy: e.clientY, moved: false, from: viewRef.current };
  };
  // A press on empty sky pans; on a star, a button or an overlay it doesn't.
  const downSky = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, .map-zoom")) return;
    press.current = { id: PAN, sx: e.clientX, sy: e.clientY, moved: false, from: viewRef.current };
  };
  // Far out, stars grow a little so they stay findable; labels keep their size.
  const dotScale = Math.min(labelScale(view.k), 1.7);
  const clusterR = useMemo(() => new Map(layout.clusters.map((c) => [c.lead, Math.max(c.r, 60)])), [layout.clusters]);

  // ---- the orbit: each lead's threads circle it, slower near the pointer,
  // and the whole map eases to a stop while a star is hovered or held ----
  const [hovered, setHovered] = useState<string | null>(null);
  const hoverStar = hovered ? starById.get(hovered) : undefined;
  const held = !!hoverStar || !!drag;
  const still = asleep || reduced;
  const orbit = useOrbit({ stars, starById, clusters: layout.clusters, saved, drag, held, still, view: viewRef });
  const pos = orbit.pos;
  // Placed as the pointer arrives, so it doesn't twitch as the map eases to a stop under it.
  const cardStyle = useMemo(() => hoverStar && cardAt(pos(hoverStar.id) ?? hoverStar, hoverStar.kind, view, box, dotScale), [hovered, view, box, dotScale]);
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
  const reportsTo = (id: string) => layout.edges.find((e) => e.kind === "tree" && e.to === id)?.from ?? null;
  const reportsToName = (id: string) => {
    const r = reportsTo(id);
    return r && !r.startsWith("project:") ? nameOf(r) : "you";
  };
  const whereOf = (s: Star) => {
    const a = s.placeholder ? undefined : agents[s.id];
    const wt = a ? state.worktrees[a.worktree_id] : undefined;
    return whereLine(s, s.project ? (state.projects[s.project]?.name ?? "") : "", wt && !wt.is_main ? wt.branch : null);
  };

  return (
    <section className={`map-view${asleep ? " is-asleep" : ""}${drag ? " is-dragging" : ""}`} aria-label="Map">
      <header className="pane-head top-band map-head" data-tauri-drag-region>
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
          <div
            className={`map-viewport${panning ? " is-panning" : ""}`}
            ref={viewport}
            onPointerDown={downSky}
            onPointerMove={(e) => orbit.pointerAt(local(e.clientX, e.clientY))}
            onPointerLeave={() => orbit.pointerAt(null)}
          >
            <div
              ref={layer}
              className={`map-layer${view.k < QUIET_BELOW ? " is-far" : ""}`}
              style={{
                width: layout.width,
                height: layout.height,
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
                ["--ls" as string]: labelScale(view.k),
              }}
            >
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
                const key = `${e.kind}:${e.from}>${e.to}`;
                const lit = e.kind === "talk" && !!hiLine && e.from === hiLine.from && e.to === hiLine.to;
                const touch = selected && (e.from === selected.id || e.to === selected.id);
                return (
                  <div
                    key={key}
                    ref={orbit.edgeRef(key, e.from, e.to)}
                    className={`map-edge is-${e.kind}${touch ? " is-touch" : ""}${lit ? " is-lit" : ""}`}
                    aria-hidden
                    style={{ ...edgeBox(a, b), opacity: e.kind === "talk" ? Math.max(0.25, e.strength) : undefined }}
                  >
                    {e.live && <span className="map-pulse" />}
                  </div>
                );
              })}
              {stars.map((s) => {
                const p = drag?.id === s.id ? drag : s;
                const big = s.kind === "top" ? 26 : s.kind === "lead" ? 20 : 12;
                const size = (big + 28) * dotScale;
                // A lead's name is never wider than its cluster, so neighbours' names don't run together.
                const room = s.kind === "lead" ? clusterR.get(s.id) : undefined;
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
                    aria-describedby={hovered === s.id ? "map-card" : undefined}
                    ref={orbit.starRef(s.id)}
                    onPointerDown={down(s.id)}
                    onPointerEnter={() => setHovered(s.id)}
                    onPointerLeave={() => setHovered((h) => (h === s.id ? null : h))}
                    onFocus={(e) => e.currentTarget.matches(":focus-visible") && setHovered(s.id)}
                    onBlur={() => setHovered((h) => (h === s.id ? null : h))}
                    onClick={() => choose(s.id)}
                    style={{
                      translate: orbit.translate(s.id),
                      left: p.x - size / 2,
                      top: p.y - size / 2,
                      width: size,
                      height: size,
                      ["--big" as string]: `${big * dotScale}px`,
                      ...(room ? { ["--lw" as string]: `${2 * room}px` } : {}),
                    }}
                  >
                    {s.state === "waiting" && <span className="map-ring" aria-hidden />}
                    <span className="map-dot" aria-hidden />
                    <span className="map-label">{s.name}</span>
                  </button>
                );
              })}
              {drag?.id === NEW_TASK && <div className="map-ghost" aria-hidden style={{ left: drag.x - 8, top: drag.y - 8 }} />}
            </div>
            {hoverStar && cardStyle && !drag && !panning && (
              <HoverCard
                key={hoverStar.id}
                star={hoverStar}
                agent={hoverStar.placeholder ? undefined : agents[hoverStar.id]}
                label={LABEL[hoverStar.state]}
                where={whereOf(hoverStar)}
                who={hoverStar.kind === "thread" ? `Started by ${startedByLine(lineage[hoverStar.id], nameOf)} · reports to ${reportsToName(hoverStar.id)}` : null}
                style={cardStyle}
              />
            )}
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
            <div className="map-zoom" role="group" aria-label="Zoom">
              <button className="btn btn-sm" onClick={() => zoomBy(1 / 1.25)} title="Zoom out (⌘-scroll or pinch)" aria-label="Zoom out">
                −
              </button>
              <button className="btn btn-sm" onClick={fit} title="Fit the whole map in view" aria-pressed={fitted.current}>
                Fit
              </button>
              <button className="btn btn-sm" onClick={() => zoomBy(1.25)} title="Zoom in (⌘-scroll or pinch)" aria-label="Zoom in">
                +
              </button>
            </div>
            {note && <div className="map-note" role="status">{note}</div>}
          </div>

          <section className="map-traffic" aria-label="Traffic">
            <div className="map-traffic-head">
              <h3>Traffic</h3>
              <span>asks, answers and handoffs between agents</span>
            </div>
            {traffic.entries.length === 0 ? (
              <Empty className="map-traffic-empty" icon="map" line="No traffic yet. When one agent asks another or hands off work, it shows here." />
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
              reportsTo={reportsToName(selected.id)}
              name={nameOf}
              where={whereOf(selected)}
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
            <Empty className="map-side-empty" icon="map" line="No agents yet. Start a task, or a lead from a project's menu, and it shows here." action={{ label: "New task", keys: "⌘N", run: newTask }} />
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
