// The thread's entries as the Read view lays them out, one row each: your
// message, a reply, a run of steps, the recap a compaction left, or where
// you stopped it, with what goes around it (the "new since" line, a time
// divider, what it thought first, the files its turn changed). A row is
// drawn again only when what it shows changed: a poll that adds to the last
// run of steps redraws that run, not the six hundred entries above it.
import { mailLine } from "../../nebula/team";
import { createContext, memo, useContext, useMemo, useRef } from "react";
import type { Entry } from "../../nebula/transcript";
import type { EntryPlan } from "../../nebula/readerTodos";
import type { ChangedFile } from "../../nebula/readerFiles";
import type { Subagent } from "../../nebula/subagents";
import type { TCompaction } from "../../nebula/contextGauge";
import type { ReadOpens } from "../../nebula/readDetail";
import { fullTime } from "../../nebula/readerTurns";
import { Stamp, TimeDivider, WorkedFor } from "../ReaderTime";
import { Seen as SeenNote } from "../ReaderArrival";
import { Compacted } from "../HealthParts";
import { Pictures } from "./Media";
import { Md, Where } from "./Md";
import { SentBody } from "./SentBody";
import { Reply, Revealed, type CheckInView, type Ship } from "./Cards";
import { Steps, Thought } from "./Steps";
import { TurnFiles } from "./Diffs";
import { OpenedPrs } from "./OpenedPr";
import { SubagentPrompt } from "./SubagentRow";
import { AnsweredLines } from "./Answered";
import { MarkChips, MessageTools } from "./HoverTools";
import type { Answered } from "../../nebula/approvals";

/** What a row can ask of the Read view. The same object through every
 *  render (useActions), so passing it doesn't redraw a row. */
export interface RowActions {
  pick: (n: number, letter: string) => void;
  /** Sends what a block of the latest reply says, with the picks. */
  say: (text: string) => void;
  /** Sends the picks on the latest reply: its Confirm. */
  confirm: () => void;
  close: () => void;
  toggleCheckIn: () => void;
  saveNote: (text: string) => void;
  point: (e: Entry) => void;
  /** Quote the message in the reply box (its hover toolbar's Reply). */
  quote: (e: Entry) => void;
  toggleTurn: (prompt: number, open: boolean) => void;
  openAgent: (sub: Subagent) => void;
}

const nothing = () => {};
export const Actions = createContext<RowActions>({
  pick: nothing,
  say: nothing,
  confirm: nothing,
  close: nothing,
  toggleCheckIn: nothing,
  saveNote: nothing,
  point: nothing,
  quote: nothing,
  toggleTurn: nothing,
  openAgent: nothing,
});

/** `fns` as an object that stays the same through renders, each of its
 *  calls running the latest of `fns`. Its keys are taken once. */
export function useActions<T extends { [k: string]: (...args: never[]) => unknown }>(fns: T): T {
  const latest = useRef(fns);
  latest.current = fns;
  return useMemo(
    () =>
      Object.fromEntries(
        Object.keys(fns).map((k) => [k, (...args: never[]) => (latest.current[k] as (...a: never[]) => unknown)(...args)]),
      ) as T,
    [],
  );
}

export interface RowProps {
  imagesOnly?: boolean;
  entry: Entry;
  agentId: string;
  root: string;
  /** Came in since the thread opened. */
  fresh: boolean;
  bubbles: boolean;
  /** A subagent's thread: replies as plain prose, without their tools. */
  plain?: boolean;
  /** A subagent's first message: the prompt it was sent, folded. */
  first?: boolean;
  /** The New line above it, in its words ("New since you were here"). */
  mark?: string | null;
  /** The time divider above it, with chat bubbles. */
  divider?: string | null;
  /** The files its turn changed, after its last reply. */
  files?: ChangedFile[] | null;
  /** The pull requests its turn opened, after its last reply. */
  prs?: string[] | null;
  /** Permission prompts you answered from here while it was last. */
  answered?: Answered[] | null;
  /** What starts open at the Read view's level (readDetail.ts); Normal's when absent. */
  detail?: ReadOpens;
  // Your message.
  /** Your message as it lands: the Sending bubble's place to take. */
  glide?: string;
  /** Seen under it, since this time (ms) when known. */
  seen?: boolean;
  seenSince?: number | null;
  /** Its turn's work, folded behind "Worked for …" once over. */
  worked?: { line: string; open: boolean } | null;
  // A reply.
  /** Your message after it, which may answer its blocks. */
  said?: string | null;
  /** The reply box, on the latest, while a block's answers are in it. */
  inBox?: string;
  latest?: boolean;
  live?: boolean;
  sent?: boolean;
  picks?: Record<number, string>;
  closable?: boolean;
  landed?: string | null;
  checkIn?: CheckInView | null;
  ship?: Ship | null;
  thread?: { n: number; entries: Entry[] };
  marks?: Record<number, "revised" | "superseded">;
  changed?: number[];
  flashKey?: number;
  pointed?: boolean;
  /** This reply is being captured for Point at this; `pointBusy` another is. */
  pointing?: boolean;
  pointBusy?: boolean;
  waiting?: boolean;
  notesFolder?: string;
  // A run of steps.
  stepsLive?: boolean;
  /** The working line names its step under way (Steps.tsx). */
  stepSaid?: boolean;
  plan?: EntryPlan | null;
  subsRunning?: boolean;
  thisTurn?: boolean;
  /** Its subagents open in a sheet (not Codex's: their logs aren't kept). */
  opens?: boolean;
  // A compaction's recap.
  /** Its sizes before and after, from the log. */
  compaction?: TCompaction | null;
}

/** Props compared by what they say, not by identity: small objects made
 *  again on every poll (your answers, a plan, a check-in's state). */
const BY_VALUE = new Set(["picks", "marks", "changed", "plan", "worked", "checkIn", "prs", "compaction", "answered"]);

function sameRow(a: RowProps, b: RowProps): boolean {
  const keys = Object.keys(a) as (keyof RowProps)[];
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (k) =>
      Object.is(a[k], b[k]) ||
      (BY_VALUE.has(k) && typeof a[k] === "object" && typeof b[k] === "object" && JSON.stringify(a[k]) === JSON.stringify(b[k])),
  );
}

const NO_PICKS: Record<number, string> = {};

/** One entry and what goes around it. */
export const EntryRow = memo(function EntryRow(p: RowProps) {
  const e = p.entry;
  const images = e.images?.length ? (
    <div className="rd-reply"><Pictures paths={e.images} from={p.agentId} /></div>
  ) : null;
  if (p.imagesOnly) return images;
  return (
    <>
      {p.mark && (
        <p className="rd-since" role="separator" aria-label={p.mark}>
          <span>{p.mark}</span>
        </p>
      )}
      {p.divider && <TimeDivider label={p.divider} />}
      {e.thought && e.kind !== "you" && <Thought thought={e.thought} open={!!p.detail?.thought} />}
      {e.kind === "you" ? (
        p.plain ? (
          p.first ? <SubagentPrompt text={e.text} /> : <div className="rd-you">{e.text}</div>
        ) : (
          <YouRow {...p} />
        )
      ) : e.kind === "claude" ? (
        p.plain ? (
          <div className="rd-reply">
            <Md text={e.text} />
          </div>
        ) : (
          <ReplyRow {...p} />
        )
      ) : e.kind === "steps" ? (
        <StepsRow {...p} />
      ) : e.kind === "summary" ? (
        <Compacted entry={e} agent={p.plain ? undefined : p.agentId} compaction={p.compaction}>
          <Md text={e.text} />
        </Compacted>
      ) : (
        <p className={`rd-note${p.fresh ? " is-new" : ""}`}>{p.plain ? "Stopped" : "Stopped by you"}</p>
      )}
      {images}
      {p.files && <TurnFiles files={p.files} root={p.root} />}
      {p.prs && <OpenedPrs urls={p.prs} />}
      {p.answered && <AnsweredLines list={p.answered} />}
    </>
  );
}, sameRow);

/** Your message, with its pictures, its hover toolbar, its time, its
 *  marks, Seen, and the line its turn's work folds behind. */
function YouRow({ entry: e, agentId, fresh, bubbles, glide, seen, seenSince, worked }: RowProps) {
  const act = useContext(Actions);
  // Typed by Observatory, not by you (team.ts).
  const told = mailLine(e.text);
  if (told)
    return (
      <>
        <p data-n={e.n} className={`rd-note${fresh ? " is-new" : ""}`}>
          {told}
        </p>
        {worked && <WorkedFor line={worked.line} open={worked.open} onToggle={(open) => act.toggleTurn(e.n, open)} />}
      </>
    );
  return (
    <>
      <div data-n={e.n} data-glide={glide} className={`rd-you${fresh && !glide ? " is-new" : ""}`} title={bubbles ? fullTime(e.at) : undefined}>
        <SentBody text={e.text} from={agentId} fold={e.n} />
        <MessageTools entry={e} agentId={agentId} mine onReply={() => act.quote(e)} onSaveNote={() => act.saveNote(e.text)} />
      </div>
      {!bubbles && <Stamp at={e.at} className="rd-time rd-you-time" />}
      <MarkChips agentId={agentId} n={e.n} mine />
      {bubbles && <SeenNote show={!!seen} since={seenSince ?? null} />}
      {worked && <WorkedFor line={worked.line} open={worked.open} onToggle={(open) => act.toggleTurn(e.n, open)} />}
    </>
  );
}

/** A reply: its card or prose, faded in when new, with its hover toolbar
 *  (HoverTools.tsx) and the marks set on it under it. */
function ReplyRow(p: RowProps) {
  const act = useContext(Actions);
  const e = p.entry;
  const { thread } = useContext(Where);
  return (
    <>
      <Revealed data-n={e.n} on={p.fresh} whole={p.bubbles} className={`rd-reply${p.pointed ? " is-pointed" : ""}${p.fresh ? " is-new" : ""}`}>
        <Reply
          home={{ id: `${thread ?? p.agentId}:${e.n}`, said: p.said ?? null, box: p.inBox, send: act.say }}
          ship={p.ship}
          text={e.text}
          from={p.agentId}
          live={!!p.live}
          sent={!!p.sent}
          picks={p.picks ?? NO_PICKS}
          onPick={act.pick}
          onConfirm={act.confirm}
          onClose={p.closable ? act.close : undefined}
          landed={p.landed}
          checkIn={p.checkIn}
          thread={p.thread}
          marks={p.marks}
          changed={p.changed}
          flashKey={p.flashKey}
        />
        <MessageTools
          entry={e}
          agentId={p.agentId}
          stamp
          onReply={() => act.quote(e)}
          onSaveNote={() => act.saveNote(e.text)}
          notesFolder={p.notesFolder}
          onPoint={p.waiting ? undefined : () => act.point(e)}
          pointing={p.pointing}
          pointBusy={p.pointBusy}
        />
      </Revealed>
      <MarkChips agentId={p.agentId} n={e.n} />
    </>
  );
}

/** A run of steps. */
function StepsRow(p: RowProps) {
  const act = useContext(Actions);
  return (
    <Steps
      entry={p.entry}
      root={p.root}
      fresh={p.fresh}
      live={!!p.stepsLive}
      said={!!p.stepSaid}
      plan={p.plan ?? null}
      subsRunning={!!p.subsRunning}
      thisTurn={!!p.thisTurn}
      open={!!p.detail?.steps}
      outputs={!!p.detail?.output}
      onOpenAgent={p.opens ? act.openAgent : undefined}
    />
  );
}
