// The parts a lead's desk (LeadDesk.tsx) and the top lead's and the
// assistant's talk (LeadTalk.tsx) share: the empty talk, the dots while it
// works, the notes on the way to an answer, and the desk down the side.
import { useEffect, useState, type ReactNode } from "react";
import type { LeadEntry } from "../nebula/leadChat";
import type { TalkRow } from "../nebula/talkRows";
import { SayAvatar } from "./ChatLines";
import { Fold } from "./Fold";
import { LeadAvatar } from "./LeadAvatar";
import { ListMotion } from "./ListMotion";
import { Md, useNow } from "./reader";

/** What to ask first, in an empty talk. */
const STARTERS = ["What's waiting on me?", "What should I do next?", "What changed since yesterday?"];

export function TalkStart({ lead, blocked, onAsk }: { lead: LeadEntry; blocked: boolean; onAsk: (q: string) => void }) {
  const says = lead.assistant
    ? "Quick answers about every project, on every machine. Longer work, it starts as a task."
    : lead.projectId === null
      ? "One lead over every project. Ask it anything, or hand it work to pass on."
      : `Ask about ${lead.name}, or give it work: it starts the threads and keeps an eye on them.`;
  return (
    <div className="talk-start">
      <LeadAvatar pet={lead.pet} size={44} />
      <p>{says}</p>
      <div className="talk-starters">
        {STARTERS.map((q) => (
          <button key={q} type="button" className="btn btn-sm" disabled={blocked} onClick={() => onAsk(q)}>
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}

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
