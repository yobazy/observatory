// Small parts of the top lead's and the assistant's chat (LeadTalk.tsx).
import type { LeadEntry } from "../nebula/leadChat";
import type { TalkRow } from "../nebula/talkRows";
import { SayAvatar } from "./ChatLines";
import { Md, useNow } from "./reader";

/** What to ask first, in an empty chat. */
const STARTERS = ["What's waiting on me?", "What should I do next?", "What changed since yesterday?"];

export function TalkStart({ assistant, blocked, onAsk }: { assistant: boolean; blocked: boolean; onAsk: (q: string) => void }) {
  return (
    <div className="chat-empty talk-start">
      <p>{assistant ? "Quick answers about every project, on every machine. Longer work, it starts as a task." : "One lead over every project. Ask it anything, or hand it work to pass on."}</p>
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
  return (
    <>
      {day && <div className="chat-day">{day}</div>}
      <details className="talk-steps">
        <summary>{steps.length === 1 ? "1 note on the way" : `${steps.length} notes on the way`}</summary>
        {steps.map((s) => (
          <Md key={s.key} text={s.text} className="chat-md" />
        ))}
      </details>
    </>
  );
}

/** It's working: its dots, and after a while for how long. */
export function Typing({ lead, first, since }: { lead: LeadEntry; first: boolean; since: number | null }) {
  const now = useNow(since !== null);
  const s = since === null ? 0 : Math.floor((now - since) / 1000);
  return (
    <div className={`chat-say is-pet${first ? "" : " is-more"}`} role="status">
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
