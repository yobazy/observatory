// The parts a lead's desk (LeadDesk.tsx) and the top lead's and the
// assistant's talk (LeadTalk.tsx) share: the page's two shapes, the dots while
// it works, the notes on the way to an answer, and the desk down the side.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";
import type { LeadEntry } from "../nebula/leadChat";
import type { TalkRow } from "../nebula/talkRows";
import { SayAvatar } from "./ChatLines";
import { Fold } from "./Fold";
import { ListMotion } from "./ListMotion";
import { Md, useNow } from "./reader";

/** What it said on the way to its answer, folded. */
export function TalkSteps({ steps, day }: { steps: Extract<TalkRow, { kind: "steps" }>["steps"]; day: string | undefined }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {day && <div className="chat-day">{day}</div>}
      <div className={`talk-steps${open ? " is-open" : ""}`}>
        <button type="button" className="talk-steps-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {steps.length === 1 ? "1 note on the way" : `${steps.length} notes on the way`}
        </button>
        <Fold open={open}>
          {steps.map((s) => (
            <Md key={s.key} text={s.text} className="chat-md" />
          ))}
        </Fold>
      </div>
    </>
  );
}

/** How long the dots wait for a reply that ended its turn but isn't in the
 *  log yet, so the talk doesn't close up and open again. */
const DOTS_MS = 1_200;

/** Whether the dots show: while it works, and a moment on when your message
 *  is still the last thing said. */
export function useDots(working: boolean, unanswered: boolean): boolean {
  const [held, setHeld] = useState(working);
  useEffect(() => {
    if (working) return setHeld(true);
    const t = setTimeout(() => setHeld(false), DOTS_MS);
    return () => clearTimeout(t);
  }, [working]);
  return working || (held && unanswered);
}

/** It's working: its dots, and after a while for how long. */
export function Typing({ lead, first, since }: { lead: LeadEntry; first: boolean; since: number | null }) {
  const now = useNow(since !== null);
  const s = since === null ? 0 : Math.floor((now - since) / 1000);
  return (
    <div className={`chat-say is-pet${first ? "" : " is-more"}`} data-typing role="status">
      <SayAvatar lead={lead} first={first} />
      <div className="chat-bubble talk-typing">
        <span className="chat-typing" aria-label={`${lead.title} is working`}>
          <i />
          <i />
          <i />
        </span>
        {s >= 10 && <span aria-hidden>{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`}</span>}
      </div>
    </div>
  );
}

/** Back to the end of the talk, once you've scrolled up from it. */
export function TalkLatest({ follow: { behind, missed, toLatest } }: { follow: { behind: boolean; missed: boolean; toLatest: () => void } }) {
  if (!behind && !missed) return null;
  return (
    <div className="talk-latest-at">
      <button type="button" className="rd-latest" onClick={toLatest}>
        ↓ {missed ? "New reply" : "Latest"}
      </button>
    </div>
  );
}

/** What the pane is made of, down to what moves as one. */
const PANE_PARTS = ".group-head, .group-btn, .desk-row, .desk-left-do, .desk-quiet, .desk-held, .desk-none, .desk-log-row, .desk-tally, .talk-side-all, .group-more";

/** The page as it changes shape, everything from where it was. The talk
 *  glides over, by as much as it moved: in a narrow window only its width
 *  changes. The pane at its new width wraps its lines anew: it glides across whole,
 *  its rows go up or down to their places, and words that fall differently
 *  fade in as they go. */
function recast(body: HTMLElement, side: HTMLElement | null, asked: boolean) {
  const all = [...(side?.querySelectorAll<HTMLElement>(PANE_PARTS) ?? [])].filter((el) => !el.closest("[data-ghost]"));
  const parts = all.filter((el) => !el.parentElement!.closest(PANE_PARTS));
  const whole = [...body.querySelectorAll<HTMLElement>(".talk-col, .talk-foot"), ...(side ? [side] : [])];
  const lefts = () => whole.map((el) => el.getBoundingClientRect().left);
  const places = () => parts.map((el) => ({ box: el.getBoundingClientRect(), high: el.querySelector<HTMLElement>(".desk-row-sub")?.offsetHeight ?? 0 }));
  const shape = (is: boolean) => (body.classList.toggle("is-asked", is), body.classList.toggle("is-quiet", !is));
  // Both widths are measured now, before anything is drawn.
  shape(!asked);
  const [from, fromLeft] = [places(), lefts()];
  shape(asked);
  const [to, toLeft] = [places(), lefts()];
  const view = side?.getBoundingClientRect();
  const glide = { duration: dur("chat"), easing: ease("smooth"), composite: "add" } as const;
  whole.forEach((el, i) => {
    const x = fromLeft[i] - toLeft[i];
    if (x) el.animate([{ transform: `translateX(${x}px)` }, { transform: "none" }], glide);
  });
  parts.forEach((el, i) => {
    const [a, b] = [from[i], to[i]];
    if (!view || Math.min(a.box.top, b.box.top) > view.bottom || Math.max(a.box.bottom, b.box.bottom) < view.top) return;
    const y = a.box.top - b.box.top;
    // One that's moving as the list changes (ListMotion) has its way there already.
    const moving = el.getAnimations().some((x) => !(x instanceof CSSAnimation || x instanceof CSSTransition));
    if (y && !moving) el.animate([{ transform: `translateY(${y}px)` }, { transform: "none" }], glide);
    if (a.high !== b.high) el.querySelector(".desk-row-sub")?.animate({ opacity: [0, 1] }, { duration: dur("ui"), easing: ease("smooth") });
  });
}

/** The talk and the pane beside it. `asked`: a question is open and holds the
 *  page; without one the talk has it, and the pane gives it room. The talk
 *  glides across as that changes. */
export function TalkBody({ asked, ready, children }: { asked: boolean; /** It has been read, so what changes now is news. */ ready: boolean; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const was = useRef(asked);
  const read = useRef(false);
  useLayoutEffect(() => {
    const news = read.current && was.current !== asked;
    was.current = asked;
    read.current = ready;
    if (!news) return;
    const el = body.current;
    const bar = el?.querySelector(".talk-side-bar");
    // A narrow page has no pane beside it to give way.
    if (!el || (bar && getComputedStyle(bar).display !== "none")) return;
    if (reducedMotion()) {
      for (const part of el.querySelectorAll(".talk-col, .talk-side")) part.animate({ opacity: [0, 1] }, { duration: dur("ui"), easing: ease("smooth") });
      return;
    }
    recast(el, el.querySelector<HTMLElement>(":scope > .talk-side"), asked);
  }, [asked, ready]);
  return (
    <div className={`talk-body ${asked ? "is-asked" : "is-quiet"}`} ref={body}>
      {children}
    </div>
  );
}

/** What's true now, beside the talk. In a narrow column it's `facts` on a
 *  line over the talk, and opens over it, so nothing moves. Its rows glide,
 *  come and go as the work does (`data-lane` names each). */
export function TalkPane({ label, facts, children }: { label: string; facts: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <aside className={`talk-side${open ? " is-open" : ""}`} aria-label={label} onKeyDown={(e) => e.key === "Escape" && open && (e.stopPropagation(), setOpen(false))}>
      <button type="button" className="talk-side-bar" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{facts || "Nothing needs you"}</span>
        <span className="talk-side-more">{open ? "Hide" : "Show"}</span>
      </button>
      <div className="talk-side-in">
        <ListMotion attr="lane" highlight={false} />
        {children}
      </div>
    </aside>
  );
}
