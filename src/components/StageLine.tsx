// Where a piece of work stands (workStage.ts, S161), the one way it's drawn
// everywhere: under a row's title in every list, and along the top of its
// open thread with its reviews a click away.
import { itemOf, reviewsIn, stageIn, type Item } from "../nebula/itemsNow";
import { statusLabel, statusLine } from "../nebula/status";
import { useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import type { Ask } from "../nebula/workItems";
import { STAGE_LABEL, STAGE_ORDER, type StageNow } from "../nebula/workStage";
import { AgentDot } from "./StatusDot";
import { StateWord, UnreadDot } from "./StateWord";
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

const ASKS: Record<Ask, string> = { waiting: "Needs you", failed: "Failed", asks: "Needs you", unread: "" };

/** What an item's one row says needs you, and from which of its threads;
 *  null when its stage can speak. */
export function askLine(item: Item): { kind: "needs" | "failed"; word: string; from: string; text: string; more: number } | null {
  const loud = item.asks.filter((a) => a.ask === "waiting" || a.ask === "failed" || (a.ask === "asks" && reviewsIn(item, a.thread)));
  const top = loud[0];
  if (!top) return null;
  const review = reviewsIn(item, top.thread) && !!item.builder;
  const line = statusLine(top.thread);
  const text = top.ask === "failed" ? "stopped with an error" : top.ask === "asks" ? "it left something for you" : (line ?? (review ? "it's waiting on your reply" : ""));
  return { kind: top.ask === "failed" ? "failed" : "needs", word: ASKS[top.ask], from: review ? "its review" : "", text, more: loud.length - 1 };
}

/** The second line of an item's row: what needs you, else where it stands,
 *  else `plain`, as a thread on its own has it. `bare` leaves out the state
 *  word, where the row says it already. */
export function ItemLine({ item, plain, bare }: { item: Item; plain: React.ReactNode; bare?: boolean }) {
  const state = useAppState();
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
    <button type="button" className="review-open" onClick={() => (onOpen ?? selectAgent)(last)} title={`Open its review, ${last.name}: ${statusLabel(last)}`} aria-label={`Open the review of ${item.lead.name}`}>
      Review
    </button>
  );
}

/** Along the top of an open thread: the stages by name, and the item's
 *  threads to switch between. Nothing for a thread that's a whole item with
 *  no stage. */
export function StageBar({ agent }: { agent: Agent }) {
  const state = useAppState();
  const item = itemOf(state, agent);
  const now = stageIn(state, item);
  if (!now && item.threads.length < 2) return null;
  const at = now ? STAGE_ORDER.indexOf(now.stage) : -1;
  return (
    <div className="stage-pane">
      <div className="stage-bar">
        {now && now.stage !== "closed" ? (
          <ol className="stage-steps" aria-label="Stages">
            {STAGE_ORDER.map((s, i) => (
              <li key={s} className={i === at ? "is-now" : i < at ? "is-past" : undefined} aria-current={i === at ? "step" : undefined}>
                {STAGE_LABEL[s]}
              </li>
            ))}
          </ol>
        ) : (
          now && <span className="stage-name">{STAGE_LABEL.closed}</span>
        )}
        <span className="stage-words">{now?.words}</span>
        {item.threads.length > 1 && (
          <span className="stage-threads" role="group" aria-label="Its threads">
            {item.threads.map((t) => {
              const n = item.reviewers.indexOf(t);
              const label = n < 0 ? "Builder" : item.reviewers.length > 1 ? `Review ${n + 1}` : "Review";
              return (
                <button key={t.id} type="button" className={`stage-thread${t.id === agent.id ? " is-on" : ""}`} aria-current={t.id === agent.id ? "true" : undefined} onClick={() => selectAgent(t)} title={`${t.name}: ${statusLabel(t)}`}>
                  <AgentDot agent={t} />
                  {label}
                  <UnreadDot agent={t} />
                </button>
              );
            })}
          </span>
        )}
      </div>
    </div>
  );
}
