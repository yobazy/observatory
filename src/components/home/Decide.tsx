// Decide: one question on screen, with what you need to answer it, and the
// ones you put off and sent beside it. The card stays while new questions
// arrive behind it, and moves on only once its answer arrived, it's put off,
// or you step on from one that was answered elsewhere.
import { useEffect, useRef, useState } from "react";
import { useAppState } from "../../nebula/store";
import { counts } from "../../nebula/home/counts";
import { getDesk, newRun, setDesk, showCard, useDesk } from "../../nebula/home/desk";
import { underWay } from "../../nebula/home/handoff";
import { stopLine } from "../../nebula/home/later";
import { contentOf, placeOf, type Row } from "../../nebula/home/queue";
import { checkAgain, isAnswered, outgoing } from "../../nebula/home/send";
import { plain } from "../../nebula/home/words";
import { firstQuestion } from "../../nebula/inboxAnswers";
import { openThread } from "../../nebula/miniBoardBridge";
import { leftUnsent } from "../QuickAnswer";
import { DecideCard } from "./DecideCard";
import { DecideLead } from "./DecideLead";
import { DecidePrompt } from "./DecidePrompt";
import { DecideRail } from "./DecideRail";
import { cameBack, putOff, type Queue } from "./useQueue";

/** A thread read again drops out of the list for a moment: this long is gone. */
const GONE_MS = 1500;

export function Decide({ queue, onResume }: { queue: Queue; onResume: () => void }) {
  const state = useAppState();
  const desk = useDesk();
  const out = outgoing.use();
  const { current, stopped } = desk;
  const { due } = queue;
  const nameOf = (r: Pick<Row, "w" | "project">) => [state.projects[r.project]?.name, r.w.agent.name].filter(Boolean).join(" / ");
  const comeUp = (r: Row | undefined) => showCard(r ?? null, r ? `${nameOf(r)}. ${r.w.prompt ? "Waiting in its terminal" : plain(firstQuestion(r.w.card)?.text ?? "Waits on your reply")}` : "No more questions");
  /** On to the next, not back to this one. */
  const next = () => {
    const was = getDesk().current?.w;
    // Its thread may have stopped on another prompt since.
    comeUp(due.find((r) => r.w.agent.id !== was?.agent.id || (r.w.prompt && !!was && contentOf(r.w) !== contentOf(was))));
  };

  // The card's thread as it is now. A prompt that's gone is another question.
  const found = current ? due.find((r) => r.w.agent.id === current.w.agent.id && r.w.prompt === current.w.prompt) : undefined;
  const live = found && (!found.w.prompt || contentOf(found.w) === contentOf(current!.w)) ? found : undefined;
  const handoff = current ? out[current.w.agent.id] : undefined;
  const busy = !!handoff && underWay(handoff.phase);
  const wentThere = !!current && isAnswered(current.w) && !live;
  useEffect(() => {
    if (queue.reading || busy) return;
    if (wentThere) next();
    else if (!current && !stopped) comeUp(due[0]);
  });

  // Coming back to an end where nothing had been asked: on with what is now.
  const back = useRef(true);
  useEffect(() => {
    if (queue.reading || !back.current) return;
    back.current = false;
    const { run } = getDesk();
    if (stopped && due.length && !run.sent && !run.saved.length) newRun();
  }, [queue.reading]);

  // Missing a moment is only its thread being read again.
  const [gone, setGone] = useState(false);
  useEffect(() => {
    setGone(false);
    if (!current || live || queue.reading) return;
    const t = setTimeout(() => setGone(true), GONE_MS);
    return () => clearTimeout(t);
  }, [current?.w.agent.id, !live, queue.reading]);
  // One that may have arrived, whose question is gone: it likely did.
  useEffect(() => {
    if (gone && handoff?.phase === "unknown") void checkAgain(handoff.agent);
  }, [gone, handoff?.id, handoff?.phase]);

  // A new card takes the keys to its question, for the next Tab and for a
  // screen reader; the line below says which one it is.
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    card.current?.querySelector<HTMLElement>("[data-hub-focus]")?.focus({ preventScroll: true });
    card.current?.closest(".hub-body")?.scrollTo({ top: 0 });
  }, [current?.since, stopped]);
  useEffect(() => () => counts.show(null, null), []);

  const later = (until: string) => {
    if (!current) return;
    putOff((live ?? current).w, until);
    next();
  };
  const review = (r: Row) => {
    cameBack(r.w, "early");
    comeUp(r);
  };
  const upNext = due.find((r) => r.w.agent.id !== current?.w.agent.id);
  const place = placeOf(desk.run.sent + desk.run.saved.length, due.length);
  const shown = live ?? current;
  return (
    <div className="hub-cols">
      <div className="hub-main" ref={card}>
        <p className="sr-only" role="status" aria-live="polite">
          {desk.announce}
        </p>
        {queue.reading && !current ? (
          <p className="hub-reading" role="status">
            Reading your threads…
          </p>
        ) : !shown ? (
          <Stopped arrived={due.length} onReview={() => (newRun(), comeUp(due[0]))} onResume={onResume} />
        ) : gone && !live && !busy ? (
          <Gone key={shown.w.agent.id} row={shown} name={nameOf(shown)} onNext={next} />
        ) : (
          <>
            {shown.w.prompt ? (
              <DecidePrompt key={shown.w.agent.id} row={shown} name={nameOf(shown)} place={place} onLater={later} onDone={next} />
            ) : shown.w.lead ? (
              <DecideLead key={shown.w.agent.id} row={shown} name={nameOf(shown)} place={place} onLater={later} onDone={next} />
            ) : (
              <DecideCard key={shown.w.agent.id} row={shown} was={current!} name={nameOf(shown)} place={place} onLater={later} />
            )}
            {upNext && (
              <p className="hub-next">
                Next up · <span>{nameOf(upNext)}</span>
              </p>
            )}
          </>
        )}
      </div>
      <DecideRail queue={queue} onReview={review} nameOf={nameOf} />
    </div>
  );
}

/** Its thread stopped asking while the card was up: say so, and wait for you. */
function Gone({ row, name, onNext }: { row: Pick<Row, "w" | "project">; name: string; onNext: () => void }) {
  const state = useAppState();
  const id = row.w.agent.id;
  const a = state.agents[id];
  const last = outgoing.use()[id];
  const unsure = last?.phase === "unknown" && last.shown.n === row.w.n;
  const typed = row.w.prompt ? leftUnsent(row.w.agent) : "";
  const machine = state.machineOf[id];
  const away = !a || state.link.state !== "connected" || (machine && state.hubs[machine]?.state !== "connected");
  const why = away
    ? `${machine ?? "Its machine"} can't be reached right now. The question comes back when it can.`
    : a.archived
      ? "The thread was closed."
      : a.status === "running"
        ? "It was answered elsewhere, or the thread went on by itself. It's working again."
        : "The thread isn't asking this any more.";
  return (
    <article className="hub-card">
      <p className="hub-where">{name}</p>
      <h2 className="hub-q" tabIndex={-1} data-hub-focus>
        {away ? "This one is out of reach" : "This one is settled"}
      </h2>
      <p className="hub-say">
        {why} {unsure ? "Your answer from here was typed, but couldn't be confirmed." : "Nothing more was sent from here."} {!row.w.prompt && "Anything you wrote is kept."}
      </p>
      {typed && <p className="hub-say">You&apos;d typed, and not sent: “{typed}”</p>}
      <div className="hub-actions">
        <button className="btn btn-primary" onClick={onNext}>
          Next
        </button>
        {a && (
          <button className="btn" onClick={() => openThread(id)}>
            View thread
          </button>
        )}
      </div>
    </article>
  );
}

/** The end of a run: what was done, then on with your work or be done. What
 *  comes in meanwhile waits for you to ask. */
function Stopped({ arrived, onReview, onResume }: { arrived: number; onReview: () => void; onResume: () => void }) {
  const { run, finished } = useDesk();
  const line = stopLine(run.sent, run.saved, new Date());
  const some = run.sent + run.saved.length > 0;
  return (
    <article className={`hub-card hub-stop${finished ? " is-quiet" : ""}`}>
      <h2 className="hub-q" tabIndex={-1} data-hub-focus>
        {some || !arrived ? line : `${arrived} ${arrived === 1 ? "question" : "questions"} came in`}
      </h2>
      <p className="hub-say">
        {finished ? "That's it for now. New questions wait here until you ask for them." : some ? "That was the last question. A good place to stop." : arrived ? "Nothing was waiting when you got here." : "No thread is waiting on an answer from you."}
      </p>
      <div className="hub-actions">
        {arrived > 0 && (
          <button className="btn btn-primary" onClick={onReview}>
            Review {arrived} new {arrived === 1 ? "question" : "questions"}
          </button>
        )}
        <button className={`btn${arrived || finished ? "" : " btn-primary"}`} onClick={onResume}>
          Resume work
        </button>
        {!finished && (
          <button className="btn" onClick={() => setDesk({ finished: true })}>
            Finish
          </button>
        )}
      </div>
    </article>
  );
}
