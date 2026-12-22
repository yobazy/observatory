import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { subagentOf, subagentClock, stateLine, type Subagent } from "../../nebula/subagents";
import type { Entry, Act } from "../../nebula/transcript";
import { dur, useReducedMotion } from "../../nebula/reducedMotion";
import { COATS, FRAMES } from "../../vendor/pixel-pets/frames";
import { PixelSprite, paletteOf, WorkCat } from "../Pet";
import { COAT } from "../petFrames";
import { useNow } from "./useNow";
import "./threadTeam.css";

const animals = ["frog", "dog", "penguin", "bunny"] as const;

function Worker({ sub, slot, open }: { sub: Subagent; slot: number; open: () => void }) {
  const [hover, setHover] = useState(false);
  const reduced = useReducedMotion();
  const active = sub.state === "running";
  const now = useNow(active && hover);
  const elapsed = subagentClock(sub, now);
  const animal = animals[slot];
  const side = slot % 2 ? 1 : -1;
  const distance = side * (slot < 2 ? 1 : 2);
  const [walking, setWalking] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setWalking(false), dur("chat"));
    return () => clearTimeout(timer);
  }, []);
  const moving = !reduced && (walking || sub.state === "done");
  const pose = hover ? "lookUp" : moving ? "walkA" : "sit";
  const colors = paletteOf(COATS[animal][0]);
  const label = [sub.about, stateLine(sub), elapsed].filter(Boolean).join(" · ");
  return (
    <button inert={sub.state === "done"} className={`team-worker ${side < 0 ? "team-left" : "team-right"} team-${sub.state}`} aria-label={label} onClick={open}
      style={{ "--place": distance, "--face": moving && active ? side : -side } as CSSProperties}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)} onBlur={() => setHover(false)}>
      <span className="team-mark">{active ? "•••" : sub.state === "done" ? "✓" : "!"}</span>
      <span className="team-body">
        <PixelSprite rows={FRAMES[animal][pose]} colors={colors} width={33} />
        {moving && !hover && <PixelSprite rows={FRAMES[animal].walkB} colors={colors} width={33} />}
      </span>
      <span className="team-name">{sub.about}</span>
      {hover && <span className="team-tip">{label}</span>}
    </button>
  );
}

interface Props {
  entries: Entry[];
  running: boolean;
  turnFrom: number;
  open: (sub: Subagent) => void;
  name: string;
  busy: boolean;
  needs: boolean;
  act: Act | null;
  what: string;
  failed: number;
}

export function ThreadTeam({ entries, running, turnFrom, open, name, busy, needs, act, what, failed }: Props) {
  const calls = useMemo(() => entries.flatMap(e => e.steps.flatMap(step => {
    const sub = subagentOf(step, { running, thisTurn: e.n > turnFrom });
    return sub?.call && (e.n > turnFrom || (sub.background && sub.state !== "failed")) ? [sub] : [];
  })), [entries, running, turnFrom]);

  // Keep a worker's spot through the handoff. Never replay historical completions.
  const [slots, setSlots] = useState<(string | undefined)[]>([]);
  const timers = useRef(new Map<string, number>());
  useEffect(() => () => {
    timers.current.forEach(id => clearTimeout(id));
    timers.current.clear();
  }, []);
  const active = calls.filter(s => s.state === "running" || s.state === "failed");
  useEffect(() => {
    const next = slots.slice();
    slots.forEach((id, i) => {
      if (!id) return;
      const sub = calls.find(s => s.call === id);
      if (sub?.state === "done") {
        if (!timers.current.has(id)) timers.current.set(id, window.setTimeout(() => {
          timers.current.delete(id);
          setSlots(old => old.map(key => key === id ? undefined : key));
        }, dur("view")));
      } else if (!sub || sub.state === "stopped") next[i] = undefined;
    });
    for (const sub of active) {
      if (next.includes(sub.call)) continue;
      const free = animals.findIndex((_, i) => !next[i]);
      if (free < 0) break;
      next[free] = sub.call;
    }
    if (next.some((id, i) => id !== slots[i])) setSlots(next);
  }, [calls, slots]);
  const extra = active.filter(s => !slots.includes(s.call));
  return (
    <div className="thread-team">
      <div className={needs ? "team-main team-needs" : "team-main"} title={needs ? "Needs you" : busy ? what || "Working" : "Ready"}>
        {(busy || needs) && <span className="team-mark">{needs ? "!" : "•••"}</span>}
        {busy ? <WorkCat act={act} what={what} failed={failed} /> :
          <span className="team-idle"><PixelSprite rows={FRAMES.cat.sit} colors={paletteOf(COAT)} width={42} /><PixelSprite rows={FRAMES.cat.blink} colors={paletteOf(COAT)} width={42} /></span>}
        <span className="team-name">{name}</span>
      </div>
      {slots.map((id, slot) => {
        const sub = calls.find(s => s.call === id);
        return sub && <Worker key={id} slot={slot} sub={sub} open={() => open(sub)} />;
      })}
      {!!extra.length && <details className="team-more">
        <summary aria-label="More workers">+{extra.length}</summary>
        <div>{extra.map(s => <button key={s.call} onClick={e => {
          const menu = e.currentTarget.closest("details")!;
          menu.open = false;
          menu.querySelector("summary")?.focus();
          open(s);
        }}>{s.about} · {stateLine(s)}</button>)}</div>
      </details>}
    </div>
  );
}
