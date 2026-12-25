// A thread stopped on a choice in its terminal (a permission, a question), on
// Decide: the choice as buttons, answered in the terminal as Decisions does.
import { useEffect, useRef } from "react";
import { getDesk, setDesk } from "../../nebula/home/desk";
import { counts } from "../../nebula/home/counts";
import type { Row } from "../../nebula/home/queue";
import { openThread } from "../../nebula/miniBoardBridge";
import { promptLine } from "../../nebula/resolvedDecisions";
import { answered } from "../InboxMoving";
import { QuickAnswer } from "../QuickAnswer";
import { LaterButton } from "./LaterButton";

export function DecidePrompt({ row, name, place, onLater, onDone }: { row: Pick<Row, "w" | "project">; name: string; place: string; onLater: (until: string) => void; onDone: () => void }) {
  const { agent, said, asked } = row.w;
  // Answered in its terminal: no review of its own to time.
  useEffect(() => counts.show(null, null), [agent.id]);
  const up = useRef(true);
  useEffect(() => ((up.current = true), () => void (up.current = false)), []);
  const picked = () => {
    answered(row.w);
    went();
  };
  // Words typed there aren't followed to their log, so they're not listed as sent.
  const went = () => {
    // You went on while it was on its way: the card up now is another.
    if (!up.current) return;
    const { run } = getDesk();
    setDesk({ run: { ...run, sent: run.sent + 1 } });
    onDone();
  };
  return (
    <article className="hub-card">
      <div className="hub-top">
        <p className="hub-where">{name}</p>
        <span className="hub-place">{place}</span>
      </div>
      <h2 className="hub-q" tabIndex={-1} data-hub-focus>
        {promptLine(said, asked)}
      </h2>
      <p className="hub-say">It stopped on this in its terminal, and waits for you to choose.</p>
      <QuickAnswer
        agent={agent}
        onOpen={() => openThread(agent.id)}
        every={3000}
        onPicked={picked}
        onReplied={went}
      />
      <div className="hub-actions">
        <LaterButton onLater={onLater} />
        <button className="btn" onClick={() => openThread(agent.id)}>
          View thread
        </button>
      </div>
    </article>
  );
}
