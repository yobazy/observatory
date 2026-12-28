// One row of a lead's chat (nebula/leadRows.ts), drawn again only when what
// it shows changes: not for a key typed in the reply box, a blink of the
// lead's face or another thread moving.
import { memo } from "react";
import type { Agent } from "@shared/nebula/types";
import type { LeadEntry } from "@shared/nebula/leadChat";
import type { LeadRow as Row } from "@/nebula/leadRows";
import { eventLines, type Picks } from "@/nebula/replyCards";
import type { Deliver } from "@/nebula/outbox";
import { same } from "@/lib/same";
import { AskRow, EventLine, Mine, Question, Said, TaskCard, Typing } from "./ChatParts";
import { TimeDivider } from "./Bubble";
import { OutNote } from "./Outgoing";
import { ReplyEntry } from "./ReplyEntry";
import { EventRun } from "./EventRun";
import { ThreadChips } from "./ThreadChips";

export interface LeadRowProps {
  hostId: string;
  lead: LeadEntry;
  agent: Agent;
  row: Row;
  /** Your bubbles' colour. */
  tint: string;
  /** A reply's card, still to answer or as it was. */
  live: boolean;
  answered?: Picks;
  sentWord?: string;
  /** Your message after it, whole. */
  after?: string;
  deliver: Deliver;
  /** Yes or No to an ASK line. Kept the same between renders. */
  onAsk(row: Extract<Row, { kind: "ask" }>, yes: boolean): Promise<void>;
  /** Answer one of its questions in the reply box. Kept the same too. */
  onAnswer(question: string): void;
}

export const LeadRow = memo(function LeadRow({ hostId, lead, agent, row, tint, live, answered, sentWord, after, deliver, onAsk, onAnswer }: LeadRowProps) {
  switch (row.kind) {
    case "time":
      return <TimeDivider label={row.label} />;
    case "me":
      return <Mine text={row.text} tint={tint} />;
    case "out":
      return <Mine text={row.item.text} attach={row.item.attach} tint={tint} dim={row.item.state !== "sent"} footer={<OutNote item={row.item} />} />;
    case "event":
      return <EventLine hostId={hostId} text={row.text} thread={row.thread} />;
    case "events":
      return <EventRun hostId={hostId} rows={row.rows} />;
    case "task":
      return <TaskCard hostId={hostId} task={row.task} />;
    case "ask":
      return <AskRow lead={lead} ask={row.ask} done={row.done} threadName={row.thread} onAnswer={(yes) => onAsk(row, yes)} />;
    case "said":
      return (
        <Said lead={lead} first={row.first}>
          {/* S80: Markdown, or a card with its buttons. */}
          <ReplyEntry hostId={hostId} agent={agent} e={row.e} live={live} answered={answered} sentWord={sentWord} after={after} deliver={deliver} skip={eventLines} />
        </Said>
      );
    case "threads":
      return <ThreadChips threads={row.threads} />;
    case "question":
      return <Question lead={lead} first={row.first} text={row.text} onAnswer={row.live ? () => onAnswer(row.text) : undefined} />;
    case "typing":
      return <Typing lead={lead} first={row.first} />;
  }
}, alike);

function alike(a: LeadRowProps, b: LeadRowProps): boolean {
  return (
    a.row === b.row &&
    a.hostId === b.hostId &&
    a.agent.id === b.agent.id &&
    a.tint === b.tint &&
    a.live === b.live &&
    a.sentWord === b.sentWord &&
    a.after === b.after &&
    a.onAsk === b.onAsk &&
    a.onAnswer === b.onAnswer &&
    same(a.lead, b.lead) &&
    same(a.answered, b.answered) &&
    (!b.live || (a.agent === b.agent && a.deliver === b.deliver))
  );
}
