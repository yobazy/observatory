// How a reply arrives in the Read view (S102): the working line, which with
// chat bubbles on is a pill whose word changes in place, and the round Stop
// that stands in for Send while the turn runs. arrival.ts says which phase.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { pillTime, type Arrival } from "../nebula/arrival";
import { flash } from "../nebula/store";
import { stopTurn } from "../nebula/actions";
import { clock, type Act } from "../nebula/transcript";
import type { Agent } from "../nebula/types";
import { MORPH_MS, SEEN_DELAY_MS, SPRING, WORD_STEP_MS, springCss, springSettle } from "../nebula/motion";
import { WorkCat } from "./Pet";
import "./arrival.css";

const EASE = springCss(SPRING.omega);
// springSettle is in seconds.
const SETTLE = springSettle(SPRING.omega) * 1000;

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

/** The phone web view (S103), which moves its chat itself (S110,
 *  src/web/chatMotion.ts): the desktop's motion stands down there. */
export const onPhone = () => document.documentElement.classList.contains("is-phone");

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

/** The pill's words. They build in one at a time, WORD_STEP_MS apart, and
 *  the capsule's width springs to fit each; a new label fades the old one
 *  out where it stood and builds again. Under Reduce motion they're all
 *  there at once and the width doesn't move. */
function PillWords({ text, still }: { text: string; still: boolean }) {
  if (onPhone()) return <PhoneWords text={text} />;
  return <BuiltWords text={text} still={still} />;
}

/** On the phone, the label whole: the phone builds it (S110). */
function PhoneWords({ text }: { text: string }) {
  return (
    <span className="rd-pill-words">
      <span key={text} className="rd-pill-word">
        {text}
      </span>
    </span>
  );
}

function BuiltWords({ text, still }: { text: string; still: boolean }) {
  const [cur, setCur] = useState({ text, k: 0 });
  const [old, setOld] = useState<{ text: string; k: number } | null>(null);
  const words = cur.text.split(" ");
  const [shown, setShown] = useState(still ? words.length : 0);
  const [width, setWidth] = useState(0);
  const line = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (text === cur.text) return;
    setOld(cur);
    setCur({ text, k: cur.k + 1 });
    setShown(still ? text.split(" ").length : 0);
  }, [text]);
  useEffect(() => {
    if (shown >= words.length) return;
    const next = window.setTimeout(() => setShown((n) => n + 1), WORD_STEP_MS);
    return () => window.clearTimeout(next);
  }, [shown, cur.k]);
  useEffect(() => {
    if (!old) return;
    const done = window.setTimeout(() => setOld(null), 180);
    return () => window.clearTimeout(done);
  }, [old]);
  // As wide as the words in so far.
  useLayoutEffect(() => {
    const last = line.current?.children[shown - 1] as HTMLElement | undefined;
    setWidth(last ? last.offsetLeft + last.offsetWidth : 0);
  }, [shown, cur.k]);
  return (
    <span className="rd-pill-words" style={{ width, transition: still ? "none" : `width ${SETTLE}ms ${EASE}` }}>
      <span key={cur.k} ref={line} className="rd-pill-line">
        {words.map((w, i) => (
          <span key={i} className={`rd-pill-word${i < shown ? " is-on" : ""}`}>
            {i ? ` ${w}` : w}
          </span>
        ))}
      </span>
      {old && (
        <span key={old.k} className="rd-pill-line is-out" aria-hidden>
          {old.text}
        </span>
      )}
    </span>
  );
}

/** "Seen" under your message: in SEEN_DELAY_MS after you sent it, and when
 *  the reply comes or you send again, fading out where it stood over
 *  MORPH_MS, taking no room, so the chat glides past it. */
export function Seen({ show, since }: { show: boolean; since: number | null }) {
  // The phone waits and fades it itself (S110).
  const phone = onPhone();
  const wait = show && since && !phone ? since + SEEN_DELAY_MS - Date.now() : 0;
  const [, tick] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const due = window.setTimeout(() => tick((n) => n + 1), wait);
    return () => window.clearTimeout(due);
  }, [wait > 0, since]);
  const on = show && wait <= 0;
  const [gone, setGone] = useState(!on);
  useEffect(() => {
    if (on) return setGone(false);
    const done = window.setTimeout(() => setGone(true), MORPH_MS);
    return () => window.clearTimeout(done);
  }, [on]);
  if (!on && (gone || phone)) return null;
  return <p className={`rd-seen${on ? "" : " is-out"}`}>Seen</p>;
}

/** The "• • •" bubble where the reply will go, its dots in a wave, while
 *  the agent works. The reply grows out of it (useGlide). */
export function WaitingBubble() {
  if (onPhone()) return null; // The phone draws its own (S110).
  return (
    <div className="rd-waiting" data-glide="waiting" role="img" aria-label="Writing a reply">
      <span />
      <span />
      <span />
    </div>
  );
}

/** Your message on its way, until the thread's own copy of it shows up. */
export function Sending(props: { glide: string; text: string; sent: boolean; agent: Agent; children: ReactNode }) {
  const { agent } = props;
  return (
    <div className="rd-you is-sending" data-glide={props.glide}>
      {props.text}
      {props.children}
      <span className="rd-queued-bar" role="status">
        <span>{!props.sent ? (agent.alive ? "Sending…" : `Waking ${agent.name} to send it…`) : `Sent. ${agent.name} is picking it up`}</span>
      </span>
    </div>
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
  const still = useReducedMotion();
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
        <PillWords text={word} still={still} />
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
