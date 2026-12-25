// The lines of a lead's chat (ProjectChat.tsx, and what you two said on a
// desk, LeadDesk.tsx): your bubble, the lead's reply in its colour beside its
// face, and a small line for an event. Under a reply, a chip for each thread
// it names (ThreadChips.tsx).
import { startedIn } from "../nebula/assistant";
import { memo, useMemo, useState } from "react";
import { messageAfter } from "../nebula/replyPassage";
import type { LeadEntry } from "../nebula/leadChat";
import { splitAsks, taskStep, withoutClose, type ChatItem, type ChatTask } from "../nebula/projectChat";
import { setState, useAppState } from "../nebula/store";
import type { Entry } from "../nebula/transcript";
import { saidShort } from "../nebula/topTalk";
import { LeadAvatar } from "./LeadAvatar";
import { ThreadChips } from "./ThreadChips";
import { Fold } from "./Fold";
import { Md, Reply, SentBody } from "./reader";
import "./leadTalk.css";

/** What a lead's reply needs to answer its decisions: whether it still takes
 *  taps, what's picked, and for the latest, its thread and landed PRs. */
export type ReplyBits = {
  live: boolean;
  sent: boolean;
  picks: Record<number, string>;
  /** Those of a live card you've answered already. */
  answered?: Record<number, string>;
  /** Every answer that went, the ones being changed too. */
  given?: Record<number, string>;
  /** Take an answer that went up again, or leave it as it was. */
  onChange?: (n: number) => void;
  /** You put its decisions away: take them out again. */
  onBack?: () => void;
  /** It still waits on you: stop asking. */
  onAway?: () => void;
  /** Another reply's question comes first: its own are set small. */
  small?: boolean;
  /** Nothing of it waits on you any more: answered, asked again or put away. */
  settled?: boolean;
  onPick: (n: number, letter: string) => void;
  /** Enter on what's picked, or a double click: send it. */
  onConfirm?: () => void;
  /** Enter in an answer of your own: done with that question. */
  onKept?: () => void;
  /** Asks for a question again with the background, and whether that's on its way. */
  onContext?: (question: string, n: number) => void;
  gettingContext?: (question: string) => boolean;
  landed?: string | null;
  thread?: { n: number; entries: Entry[] };
  marks?: Record<number, "revised" | "superseded">;
};

/** A reply with nothing on it to answer, change or fill in. */
export const SAID: ReplyBits = { live: false, sent: true, picks: {}, settled: true, onPick: () => {} };

/** The lead's face beside the first reply of a run; the space it takes
 *  beside the rest, so their bubbles line up. */
export function SayAvatar({ lead, first }: { lead: LeadEntry; first: boolean }) {
  return first ? <LeadAvatar pet={lead.pet} size={30} className="chat-say-pet" /> : <span className="chat-say-pet is-gap" aria-hidden />;
}

/** Drawn again only when what it shows changes: a long talk has hundreds, and
 *  each letter you type redraws the page they're on. */
export const ChatLine = memo(function ChatLine({
  item,
  under,
  lead,
  day,
  first,
  reply,
  onAnswer,
  entries,
  yours,
}: {
  item: ChatItem;
  /** How the reply just above starts: an answer to it needn't name it. */
  under?: string | null;
  lead: LeadEntry;
  day: string | undefined;
  first: boolean;
  reply?: ReplyBits;
  /** Its questions for you are still open: answering one focuses the box. */
  onAnswer?: (question: string) => void;
  /** The lead's thread, for the commands behind a reply (the threads it names). */
  entries?: readonly Entry[];
  /** What's in the reply box, and what you've sent that isn't in the thread yet. */
  yours?: { box: string; going: string[] };
}) {
  const after = useMemo(() => messageAfter(entries ?? []), [entries]);
  const line = (() => {
    switch (item.kind) {
      case "me":
        return (
          <div className="chat-say is-me">
            <SaidAt at={item.at} />
            <div className="chat-bubble">
              <SentBody text={under ? saidShort(item.text).replaceAll(` · on “${under}”`, "") : saidShort(item.text)} from={lead.agentId} fold={`${lead.agentId}:${item.key}`} />
            </div>
          </div>
        );
      case "pet": {
        const { body, asks } = splitAsks(item.text);
        const { settled, onBack, onAway, small, ...bits } = reply ?? {};
        return (
          <div className="chat-said" data-rows>
            {body && (
              <div className={`chat-say is-pet${first ? "" : " is-more"}${settled ? " is-settled" : Object.keys(reply?.answered ?? {}).length ? " is-part" : ""}${small ? " is-small" : ""}`} data-n={item.n}>
                <SayAvatar lead={lead} first={first} />
                {reply && <Reply text={lead.projectId === null ? withoutClose(body) : body} from={lead.agentId} home={{ id: `${lead.agentId}:${item.n}`, said: after.get(item.n) ?? (yours?.going.join("\n\n") || null), box: yours?.box }} prose="chat-bubble chat-md" {...(bits as Omit<ReplyBits, "settled" | "onBack" | "onAway" | "small">)} />}
                <SaidAt at={item.at} />
              </div>
            )}
            {(onBack ?? onAway) && (
              <button type="button" className={`link-btn chat-back${onBack ? "" : " is-quiet"}`} onClick={onBack ?? onAway}>
                {onBack ? <>You put this away. <u>Answer after all</u></> : "Put away"}
              </button>
            )}
            {!(lead.assistant && startedIn(item.text).length) && <ThreadChips leadId={lead.agentId} projectId={lead.projectId} n={item.n} text={item.text} entries={entries} />}
            {asks.map((q, i) => (
              <div key={i} className={`chat-say is-pet${!body && !i && first ? "" : " is-more"}`}>
                <SayAvatar lead={lead} first={!body && !i && first} />
                <div className={`chat-bubble chat-question${onAnswer ? " is-open" : ""}`}>
                  <span className="chat-question-label">{onAnswer ? "Asks you" : "Asked you"}</span>
                  <Md text={q} className="chat-md" />
                  {onAnswer && (
                    <button type="button" className="btn btn-sm chat-question-answer" onClick={() => onAnswer(q)}>
                      Answer
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        );
      }
      case "event":
        return item.answer ? <AskedLine text={item.text} answer={item.answer.text} /> : <EventLine text={item.text} thread={item.thread} />;
      case "task":
        return <TaskLine task={item.task} />;
      case "ask":
        // A project's lead has these on its desk (LeadDesk.tsx).
        return null;
    }
  })();
  return (
    <>
      {day && <div className="chat-day">{day}</div>}
      {line}
    </>
  );
});

/** When it was said, beside it while the pointer is there. */
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const SaidAt = ({ at }: { at: number }) =>
  at ? <time className="chat-at">{clock.format(at * 1000)}</time> : null;

/** Another thread's question, with what it was told folded in. */
function AskedLine({ text, answer }: { text: string; answer: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`chat-asked${open ? " is-open" : ""}`}>
      <button type="button" className="chat-event" aria-expanded={open} title={open ? undefined : "Show what it was told"} onClick={() => setOpen(!open)}>
        <span>{text}</span>
      </button>
      <Fold open={open}>
        <Md text={answer} className="chat-md" />
      </Fold>
    </div>
  );
}

/** A task the assistant started, and how it's getting on. */
function TaskLine({ task }: { task: ChatTask }) {
  const { text, tone } = taskStep(task);
  const words = (
    <>
      <span className={`chat-task-dot is-${tone}`} aria-hidden />
      <span className="chat-thread-title">{task.branch}</span>
      <span className="chat-thread-where">{text}</span>
    </>
  );
  return (
    <div className="chat-threads">
      {task.agentId ? (
        <button type="button" className="chat-thread" onClick={() => openThread(task.agentId!)} title="Open the task">
          {words}
        </button>
      ) : (
        <span className="chat-thread is-still">{words}</span>
      )}
    </div>
  );
}

/** Open a thread the lead talks about; the lead's face above the threads
 *  comes back to the chat. */
export function openThread(agentId: string) {
  setState((s) => {
    const a = s.agents[agentId];
    return a ? { selectedProject: s.worktrees[a.worktree_id]?.project_id ?? s.selectedProject, selectedSession: { Agent: a.id } } : {};
  });
}

/** An [observatory] line; one about a thread that's still around opens it. */
function EventLine({ text, thread }: { text: string; thread?: string }) {
  const agent = useAppState().agents[thread ?? ""];
  if (!agent || agent.archived) return <div className="chat-event">{text}</div>;
  return (
    <button type="button" className="chat-event is-link" onClick={() => openThread(agent.id)} title={`Open ${agent.name}`}>
      {text}
    </button>
  );
}

/** A "Today" / "Yesterday" / date line before the first item of each day. */
export function dayLabels(items: ChatItem[], now = new Date()): Map<string, string> {
  const out = new Map<string, string>();
  const dayOf = (sec: number) => new Date(sec * 1000).toDateString();
  const today = now.toDateString();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
  let last: string | null = null;
  for (const it of items) {
    if (!("at" in it)) continue;
    const d = dayOf(it.at);
    if (d === last) continue;
    last = d;
    out.set(it.key, d === today ? "Today" : d === yesterday ? "Yesterday" : new Date(it.at * 1000).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }));
  }
  return out;
}
