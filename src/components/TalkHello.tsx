// The quiet state of a lead's page: its face, a line that means something
// now, and in an empty talk a few things to ask. It takes only the room the
// talk leaves over the box, and goes as the talk fills it.
import { useMemo, type ReactNode } from "react";
import { useWaiting } from "../nebula/decisions";
import { openLeadChat } from "../nebula/leadCalls";
import type { LeadEntry } from "../nebula/leadChat";
import { reducedMotion } from "../nebula/reducedMotion";
import { greeting } from "../nebula/talkRows";
import { threadAgents, useAppState } from "../nebula/store";
import { LeadAvatar } from "./LeadAvatar";
import { useLeadsAsking } from "./LeadAsksRow";
import { selectAgent } from "./selectAgent";
import { useBlink } from "./useBlink";

/** What to ask first, in an empty talk. */
const STARTERS = ["What's waiting on me?", "What should I do next?", "What changed since yesterday?"];

/** Large, and without a dot: its state is by its name. */
export function TalkFace({ lead }: { lead: LeadEntry }) {
  const frame = useBlink(!useMemo(reducedMotion, []));
  return <LeadAvatar pet={lead.pet} size={72} frame={frame} />;
}

export function TalkStarters({ blocked = false, onAsk }: { blocked?: boolean; onAsk: (q: string) => void }) {
  return (
    <div className="talk-starters">
      {STARTERS.map((q) => (
        <button key={q} type="button" className="talk-starter" disabled={blocked} onClick={() => onAsk(q)}>
          {q}
        </button>
      ))}
    </div>
  );
}

/** The one thing to start with, by name; the pane has the rest. */
function FirstThing(): ReactNode {
  const state = useAppState();
  const asking = useLeadsAsking();
  const thread = useWaiting()?.find((w) => !w.lead)?.agent;
  const first = asking[0];
  if (first)
    return (
      <>
        Start with{" "}
        <button type="button" className="link-btn" onClick={() => openLeadChat(first.lead.agentId)}>
          {first.names[0] ?? "a question"}
        </button>
        , from {first.lead.name}.
      </>
    );
  if (thread)
    return (
      <>
        <button type="button" className="link-btn" onClick={() => selectAgent(thread)}>
          {thread.name}
        </button>{" "}
        is waiting on you.
      </>
    );
  const busy = threadAgents(state).some((a) => !a.archived && a.status === "running");
  return busy ? "Nothing waits on you. Work is under way." : "Nothing waits on you, and nothing is running.";
}

/** The top lead's and the assistant's. With `onAsk`, the talk is empty: what
 *  it's for, and things to ask. */
export function TalkHello({ lead, blocked, onAsk }: { lead: LeadEntry; blocked?: boolean; onAsk?: (q: string) => void }) {
  const { minute } = useAppState();
  return (
    <div className={`talk-room${onAsk ? " is-empty" : ""}`} data-still>
      <div className="talk-hello">
        <TalkFace lead={lead} />
        <h2>{greeting(new Date(minute * 60_000 || Date.now()).getHours())}</h2>
        <p>
          <FirstThing />
        </p>
        {onAsk && <TalkStarters blocked={blocked} onAsk={onAsk} />}
        {onAsk && <p className="talk-for">{lead.assistant ? "It answers about every project, on every machine. Longer work, it starts as a task." : "It knows every project. Hand it work, and it passes it to that project's lead."}</p>}
      </div>
    </div>
  );
}
