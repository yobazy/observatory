// How a reply arrives in the Read view (S102): the working line, which with
// chat bubbles on is a pill whose word changes in place, and the round Stop
// that stands in for Send while the turn runs. arrival.ts says which phase.
import { useEffect, useRef, useState } from "react";
import { pillTime, type Arrival } from "../nebula/arrival";
import { flash } from "../nebula/store";
import { stopTurn } from "../nebula/actions";
import { clock, type Act } from "../nebula/transcript";
import type { Agent } from "../nebula/types";
import { MORPH_MS, SEEN_DELAY_MS, T } from "../nebula/motion";
import { WorkCat } from "./Pet";
import "./arrival.css";

/** The system's Reduce motion, kept up to date (one hook for the app). */
export { reducedMotion, useReducedMotion } from "../nebula/reducedMotion";
import { useNow } from "./reader/useNow";
import { SentBody } from "./reader/SentBody";

/** The phone web view (S103), which moves its chat itself (S110,
 *  src/web/chatMotion.ts): the desktop's motion stands down there. */
export const onPhone = () => document.documentElement.classList.contains("is-phone");

/** How long the turn under way has run, ticking. */
function Elapsed({ since }: { since: number }) {
  const now = useNow();
  if (!since) return null;
  return <span className="rd-elapsed">{clock((now - since) / 1000)}</span>;
}

/** The working line's words, faded in whole as they change. Keyed by what
 *  they say; the phone builds them itself (S110). */
function PillWords({ text }: { text: string }) {
  return (
    <span className="rd-pill-words">
      <span key={text} className="rd-pill-word">
        {text}
      </span>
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

/** Your message on its way, until the thread's own copy of it shows up. */
export function Sending(props: { glide: string; text: string; sent: boolean; agent: Agent }) {
  const { agent } = props;
  return (
    <div className="rd-you is-sending" data-glide={props.glide}>
      <SentBody text={props.text} from={agent.id} />
      <span className="rd-queued-bar" role="status">
        <span>{!props.sent ? (agent.alive ? "Sending…" : `Waking ${agent.name} to send it…`) : `Sent. ${agent.name} is picking it up`}</span>
      </span>
    </div>
  );
}

/** The working line. With chat bubbles it's one quiet row where the reply
 *  will go, and grows into it (useGlide): the cat (or, without it, a dot in
 *  the project's colour), what it's doing and, past 10s, the time. It's the
 *  thread's only moving part while it works. It fades out where it stood as the reply comes in, taking no room
 *  as it goes, so the view doesn't jump. */
export function Working(props: {
  show: boolean;
  bubbles: boolean;
  /** The reply will come in its place: it grows out of the row. */
  grows: boolean;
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
    const done = window.setTimeout(() => setGone(true), T.micro);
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
    <div
      className={`rd-pill-row${leaving ? " is-out" : ""}`}
      data-glide={show && props.grows && !onPhone() ? "waiting" : undefined}
      role="status"
    >
      {cat}
      <span className="rd-pill" title={p.title}>
        {(!cat || onPhone()) && <span className="rd-pill-dot" aria-hidden />}
        <PillWords text={word} />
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
      // A double-click on Send turns it into this before its second press:
      // that press isn't a stop.
      onClick={(e) =>
        e.detail <= 1 &&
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
