// How a reply arrives in the Read view (S102): the working line, which with
// chat bubbles on is a pill whose word changes in place, and the round Stop
// that stands in for Send while the turn runs. arrival.ts says which phase.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { pillTime, type Arrival } from "../nebula/arrival";
import { flash } from "../nebula/store";
import { stopTurn } from "../nebula/actions";
import { clock, type Act } from "../nebula/transcript";
import type { Agent } from "../nebula/types";
import { WorkCat } from "./Pet";
import "./arrival.css";

/** The system's Reduce motion, kept up to date. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const q = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** The time now, ticking each second. */
function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** How long the turn under way has run, ticking. */
function Elapsed({ since }: { since: number }) {
  const now = useNow();
  if (!since) return null;
  return <span className="rd-elapsed">{clock((now - since) / 1000)}</span>;
}

/** The pill's word, which changes in place: the old one rises out as the
 *  new one rises in, and the pill eases to the new word's width. */
function PillWord({ text }: { text: string }) {
  const [words, setWords] = useState([{ text, k: 0, out: false }]);
  const [width, setWidth] = useState<number | undefined>(undefined);
  const fresh = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    setWords((was) => {
      const last = was[was.length - 1];
      return last.text === text ? was : [{ ...last, out: true }, { text, k: last.k + 1, out: false }];
    });
  }, [text]);
  useEffect(() => {
    if (words.length < 2) return;
    const done = window.setTimeout(() => setWords((was) => was.filter((w) => !w.out)), 200);
    return () => window.clearTimeout(done);
  }, [words]);
  useLayoutEffect(() => {
    if (fresh.current) setWidth(fresh.current.offsetWidth);
  }, [words]);
  return (
    <span className="rd-pill-words" style={{ width }}>
      {words.map((w) => (
        <span key={w.k} ref={w.out ? undefined : fresh} className={`rd-pill-word${w.out ? " is-out" : ""}`} aria-hidden={w.out || undefined}>
          {w.text}
        </span>
      ))}
    </span>
  );
}

/** The working line. With chat bubbles it's the pill: an outlined capsule
 *  with a dot in the project's colour, the phase's word and, past 10s, the
 *  time. It fades out where it stood as the reply comes in, taking no room
 *  as it goes, so the view doesn't jump. */
export function Working(props: {
  show: boolean;
  bubbles: boolean;
  pet: boolean;
  act: Act | null;
  what: string;
  failed: number;
  title?: string;
  /** What it's doing, said already: a command you ran, agents in the
   *  background. Else the arrival's word. */
  text: string | null;
  arrival: Arrival;
  since: number;
}) {
  const { show, bubbles, pet } = props;
  // What it showed last, kept for the fade out.
  const last = useRef(props);
  if (show) last.current = props;
  // Gone once the fade out is over; until then it stays, leaving.
  const [gone, setGone] = useState(!show);
  useEffect(() => {
    if (show) return setGone(false);
    const done = window.setTimeout(() => setGone(true), 200);
    return () => window.clearTimeout(done);
  }, [show]);
  const now = useNow();
  if (!show && (gone || !bubbles)) return null;
  const leaving = !show;
  const p = show ? props : last.current;
  const cat = pet ? <WorkCat act={p.act} what={p.what} failed={p.failed} /> : null;
  if (!bubbles) {
    return (
      <p className="rd-note rd-working">
        {cat ?? <span className="rd-pulse" aria-hidden />}
        <span className="rd-doing" title={p.title}>
          {p.text ?? "Working…"}
        </span>
        <Elapsed since={p.since} />
      </p>
    );
  }
  const word = p.text ?? (p.arrival.pill ? p.arrival.label : "Working");
  const time = pillTime({ since: p.arrival.since ?? p.since }, now);
  return (
    <div className={`rd-pill-row${leaving ? " is-out" : ""}`} role="status">
      {cat}
      <span className="rd-pill" title={p.title}>
        <span className="rd-pill-dot" aria-hidden />
        <PillWord text={word} />
        {time && <span className="rd-pill-time" aria-hidden>· {time}</span>}
      </span>
    </div>
  );
}

/** Send, while the turn runs with nothing to send: a round Stop that does
 *  what ⌃C does. */
export function StopButton({ agent }: { agent: Agent }) {
  return (
    <button
      className="btn rd-stop"
      aria-label={`Stop ${agent.name}`}
      title={`Stop ${agent.name}'s turn (⌃C)`}
      onClick={() =>
        stopTurn(agent).then(
          () => flash(`Stopped ${agent.name}`, 1500),
          () => flash(`Couldn't stop ${agent.name}`, 4000),
        )
      }
    >
      <span className="rd-stop-square" aria-hidden />
    </button>
  );
}
