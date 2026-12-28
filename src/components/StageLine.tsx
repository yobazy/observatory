// Where a piece of work stands (workStage.ts, S161), the one way it's drawn
// everywhere: under a row's title in every list, and in its open thread's top
// band with its reviews a click away.
import { useRef, useState } from "react";
import { itemOf, reviewsIn, stageIn, type Item } from "../nebula/itemsNow";
import { STANDING_WORD, type Standing } from "../nebula/standing";
import { standingNow, threadLabel, useStandings } from "../nebula/standingNow";
import { statusLine } from "../nebula/status";
import { useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { STAGE_LABEL, STAGE_ORDER, type StageNow } from "../nebula/workStage";
import { AgentDot } from "./StatusDot";
import { StateWord, UnreadDot } from "./StateWord";
import { BandPopover } from "./BandPopover";
import { selectAgent } from "./selectAgent";
import "../stageLine.css";

/** The track: a step per stage, filled to this one. Closed fills none. */
function Track({ now }: { now: StageNow }) {
  const at = STAGE_ORDER.indexOf(now.stage);
  return (
    <span className="stage-track" aria-hidden>
      {STAGE_ORDER.slice(0, 5).map((s, i) => (
        <i key={s} className={i < at || at === 5 ? "is-past" : i === at ? "is-now" : undefined} />
      ))}
    </span>
  );
}

export function StageLine({ now, children }: { now: StageNow; children?: React.ReactNode }) {
  const rest = now.stage === "merged" || now.stage === "cleared" || now.stage === "closed";
  return (
    <span className={`stage-line${rest ? " is-rest" : ""}`}>
      <Track now={now} />
      <span className="stage-name">{STAGE_LABEL[now.stage]}</span>
      {now.words ? <span className="stage-words">{now.words}</span> : children}
    </span>
  );
}

const LOUD: (Standing | "failed")[] = ["needs", "limit", "failed"];

/** What an item's one row says needs you, and from which of its threads;
 *  null when its stage can speak. */
export function askLine(item: Item): { kind: Standing | "failed"; word: string; from: string; text: string; more: number } | null {
  const asked = new Map(item.asks.map((a) => [a.thread.id, a.ask]));
  // Its question or its limit, as its own label has it (standing.ts); else a failure, or what a review left.
  const loud = item.threads
    .flatMap((thread): { thread: Agent; kind: Standing | "failed" }[] => {
      const ask = asked.get(thread.id);
      const kind = standingNow(thread) ?? (ask === "failed" ? "failed" : ask === "waiting" || (ask === "asks" && reviewsIn(item, thread)) ? "needs" : null);
      return kind ? [{ thread, kind }] : [];
    })
    .sort((a, b) => LOUD.indexOf(a.kind) - LOUD.indexOf(b.kind));
  const top = loud[0];
  if (!top) return null;
  const review = reviewsIn(item, top.thread) && !!item.builder;
  const line = statusLine(top.thread);
  const asks = asked.get(top.thread.id) === "asks";
  const text = top.kind === "failed" ? "stopped with an error" : top.kind === "limit" ? "it can't go on yet" : asks ? "it left something for you" : (line ?? (review ? "it's waiting on your reply" : ""));
  return { kind: top.kind, word: top.kind === "failed" ? "Failed" : STANDING_WORD[top.kind], from: review ? "its review" : "", text, more: loud.length - 1 };
}

/** The second line of an item's row: what needs you, else where it stands,
 *  else `plain`, as a thread on its own has it. `bare` leaves out the state
 *  word, where the row says it already. */
export function ItemLine({ item, plain, bare }: { item: Item; plain: React.ReactNode; bare?: boolean }) {
  const state = useAppState();
  useStandings();
  const now = stageIn(state, item);
  const ask = askLine(item);
  // The thread it's titled by asks, and nothing else does: its own line says it.
  if (ask && !ask.from && !ask.more) return <>{plain}</>;
  if (ask)
    return (
      <>
        {!bare && <span className={`state-word is-${ask.kind}`}>{ask.word}</span>}{" "}
        <span className="stage-words">
          {[ask.from && `from ${ask.from}`, ask.text].filter(Boolean).join(": ")}
          {ask.more > 0 && `, and ${ask.more} more in it`}
        </span>
      </>
    );
  if (now) return <StageLine now={now} />;
  // No stage to tell of, and a review is what's going on here.
  if (item.speaks !== item.lead)
    return (
      <>
        {!bare && <StateWord agent={item.speaks} />}
        <span className="stage-words">on its review</span>
      </>
    );
  return <>{plain}</>;
}

/** Whether ItemLine has something of its own to say of an item, rather than
 *  what a thread on its own would. */
export function speaksUp(state: ReturnType<typeof useAppState>, item: Item): boolean {
  const ask = askLine(item);
  return ask ? !!ask.from || ask.more > 0 : item.speaks !== item.lead || !!stageIn(state, item);
}

/** The unread dot of an item: any of its threads has a turn you haven't read. */
export function ItemUnread({ item }: { item: Item }) {
  const unread = item.threads.find((t) => t.unseen);
  return unread ? <UnreadDot agent={unread} /> : null;
}

/** Opens an item's latest review: beside its row, since a button can't hold one. */
export function ReviewOpen({ item, onOpen }: { item: Item; onOpen?: (a: Agent) => void }) {
  const last = item.reviewers.at(-1);
  if (!last || !item.builder) return null;
  return (
    <button type="button" className="review-open" onClick={() => (onOpen ?? selectAgent)(last)} title={`Open its review, ${last.name}: ${threadLabel(last)}`} aria-label={`Open the review of ${item.lead.name}`}>
      Review
    </button>
  );
}

/** In an open thread's top band: the stage it's at, or which of the item's
 *  threads this is where there's no stage. A click shows every stage and the
 *  item's threads to switch between. Nothing for a thread that's a whole item
 *  with no stage. */
export function StageChip({ agent }: { agent: Agent }) {
  const state = useAppState();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useStandings();
  const item = itemOf(state, agent);
  const now = stageIn(state, item);
  if (!now && item.threads.length < 2) return null;
  const at = now ? STAGE_ORDER.indexOf(now.stage) : -1;
  const role = (t: Agent) => {
    const n = item.reviewers.indexOf(t);
    return n < 0 ? "Builder" : item.reviewers.length > 1 ? `Review ${n + 1}` : "Review";
  };
  const said = now ? [STAGE_LABEL[now.stage], now.words].filter(Boolean).join(": ") : role(agent);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="stage-chip"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${said}. Show its stages and threads`}
        title={`${said}\nClick for its stages${item.threads.length > 1 ? " and its other threads" : ""}`}
        onClick={() => setOpen((o) => !o)}
      >
        {now ? <StageLine now={now} /> : <span className="stage-name">{role(agent)}</span>}
      </button>
      {open && (
        <BandPopover anchor={button.current} align="left" label="Where this work stands" className="stage-pop" onClose={() => setOpen(false)}>
          {now && now.stage !== "closed" && (
            <ol className="stage-steps" aria-label="Stages">
              {STAGE_ORDER.map((s, i) => (
                <li key={s} className={i === at ? "is-now" : i < at ? "is-past" : undefined} aria-current={i === at ? "step" : undefined}>
                  <span className="stage-name">{STAGE_LABEL[s]}</span>
                  {i === at && <span className="stage-words">{now.words}</span>}
                </li>
              ))}
            </ol>
          )}
          {now?.stage === "closed" && <p className="stage-closed">{now.words}</p>}
          {item.threads.length > 1 && (
            <div className="stage-threads" role="group" aria-label="Its threads">
              {item.threads.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`stage-thread${t.id === agent.id ? " is-on" : ""}`}
                  aria-current={t.id === agent.id ? "true" : undefined}
                  title={t.name}
                  onClick={() => {
                    setOpen(false);
                    selectAgent(t);
                  }}
                >
                  <AgentDot agent={t} />
                  {role(t)}
                  <span className="stage-words">{threadLabel(t)}</span>
                  <UnreadDot agent={t} />
                </button>
              ))}
            </div>
          )}
        </BandPopover>
      )}
    </>
  );
}
