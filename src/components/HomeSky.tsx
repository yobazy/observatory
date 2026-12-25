// The top of Home: the sky over the observatory, made of your own work
// (homeSky.ts). A star is a thread and a constellation is a project, lit by
// what each is up to: warm needs you, blue is working, green is a turn you
// haven't read. Point at one for its name, click it to open it. The cat is at
// the telescope and the dome's lights are on while anything works, and both
// rest when nothing does. The far stars, or by day the clouds, drift by. A task started from the box crosses as a shooting star.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { priority } from "../nebula/continuity";
import { useHomeOut } from "../nebula/homeDesk";
import { chance, hourOf, skyOf, type Light, type Star } from "../nebula/homeSky";
import { openThread } from "../nebula/miniBoardBridge";
import { useReducedMotion } from "../nebula/reducedMotion";
import { projectAgents, sortedProjects, useAppState } from "../nebula/store";
import { CAT_W } from "./petBrain";
import { COAT, FRAMES } from "./petFrames";
import { PixelSprite, paletteOf, WorkCat } from "./Pet";
import { StateWord } from "./StateWord";
import "./homeSky.css";

const LIGHT: Record<number, Light> = { 0: "waiting", 1: "unread", 5: "running" };
const DAY = 86_400_000;
const COLORS = paletteOf(COAT);

/** The hour, kept up to date while Home is open. */
export function useHour() {
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const t = setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => clearInterval(t);
  }, []);
  return hourOf(hour);
}

export function HomeSky() {
  const state = useAppState();
  const { sky } = useHour();
  const [at, setAt] = useState<string | null>(null);
  const projects = useMemo(
    () =>
      sortedProjects(state).map((p) => ({
        id: p.id,
        name: p.name,
        threads: projectAgents(state, p.id).map((a) => ({ id: a.id, light: LIGHT[priority(a, false, 0)] ?? "quiet", at: a.status_changed_at })),
      })),
    [state.agents, state.worktrees, state.projects, state.prefs, state.machineOf, state.machineFilter],
  );
  const stars = useMemo(() => skyOf(projects), [projects]);
  const working = projects.some((p) => p.threads.some((t) => t.light === "running"));
  const over = stars.flatMap((c) => c.stars.map((s) => ({ s, project: c.id }))).find(({ s }) => s.id === at);
  const agent = over && state.agents[over.s.id];
  return (
    <div className={`sky is-${sky}`} role="group" aria-label="Your threads, as stars">
      <div className="sky-dust" aria-hidden />
      <div className="sky-clouds" aria-hidden />
      <div className="sky-open">
        <svg className="sky-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {stars.map((c) => (
            <polyline key={c.id} className={c.id === over?.project ? "is-on" : undefined} points={c.stars.map((s) => `${s.x},${s.y}`).join(" ")} />
          ))}
        </svg>
        {stars.flatMap((c) =>
          c.stars.map((s) => (
            // Every thread is in the sidebar too, so Tab goes past them to the box.
            <button
              key={s.id}
              type="button"
              tabIndex={-1}
              className={`sky-star is-${s.light}`}
              style={placeOf(s)}
              aria-label={state.agents[s.id]?.name}
              onPointerEnter={() => setAt(s.id)}
              onPointerLeave={() => setAt((was) => (was === s.id ? null : was))}
              onClick={() => openThread(s.id)}
            />
          )),
        )}
        {over && agent && (
          <div className={`sky-tip${over.s.x < 20 ? " is-left" : over.s.x > 80 ? " is-right" : ""}`} style={{ left: `${over.s.x}%`, top: `${over.s.y}%` }} aria-hidden>
            <b>{agent.name}</b>
            <span>
              {state.projects[over.project]?.name} · <StateWord agent={agent} />
            </span>
          </div>
        )}
      </div>
      <ShootingStar />
      <svg className="sky-hills" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <path className="sky-far" d="M0 62 C 14 34 26 30 40 52 S 72 66 84 36 S 96 30 100 34 V101 H0Z" />
        <path className="sky-near" d="M0 96 C 24 92 34 44 50 44 S 76 92 100 96 V101 H0Z" />
      </svg>
      <div className="sky-top">
        <Dome lit={working} />
        <span className="sky-cat">
          {working ? <WorkCat act="web" failed={0} /> : <PixelSprite rows={FRAMES.sleep} colors={COLORS} width={CAT_W} />}
        </span>
      </div>
    </div>
  );
}

/** A quiet star dims as its thread goes unvisited: a day, then a week. */
function placeOf(s: Star): CSSProperties {
  const age = Date.now() - s.at;
  return {
    left: `${s.x}%`,
    top: `${s.y}%`,
    "--glow": age < DAY ? 0.95 : age < 7 * DAY ? 0.7 : 0.45,
    "--wait": `${-(chance(s.id) * 3).toFixed(2)}s`,
  } as CSSProperties;
}

function Dome({ lit }: { lit: boolean }) {
  return (
    <svg className={`sky-dome${lit ? " is-lit" : ""}`} width="72" height="54" viewBox="0 0 72 54" aria-hidden>
      <path className="sky-dome-roof" d="M8 32 A28 28 0 0 1 64 32Z" />
      <path className="sky-dome-slit" d="M39 4.2 A28 28 0 0 1 50 8.4 L45 32 H37Z" />
      <rect className="sky-dome-rim" x="4" y="32" width="64" height="4" rx="1.5" />
      <rect className="sky-dome-wall" x="9" y="36" width="54" height="18" />
      <path className="sky-dome-door" d="M31 54 V46 A5 5 0 0 1 41 46 V54Z" />
      <rect className="sky-dome-window" x="17" y="42" width="6" height="6" rx="1" />
      <rect className="sky-dome-window" x="49" y="42" width="6" height="6" rx="1" />
    </svg>
  );
}

/** Crosses once for each task that starts while Home is open; one that waits in
 *  line for its machine hasn't yet. */
function ShootingStar() {
  const out = useHomeOut();
  const reduced = useReducedMotion();
  const seen = useRef<Set<string> | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    const started = out.filter((o) => o.state === "started" && o.thread).map((o) => o.id);
    if (seen.current && started.some((id) => !seen.current!.has(id))) setN((x) => x + 1);
    seen.current = new Set(started);
  }, [out]);
  return n && !reduced ? <span key={n} className="sky-shoot" aria-hidden /> : null;
}
