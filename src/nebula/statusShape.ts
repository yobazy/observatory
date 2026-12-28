// Each status has its own shape as well as its own color, so it still reads
// with motion reduced, in greyscale, or to someone who doesn't see the
// colors apart: working spins, waiting on you is a "?", gone wrong is a
// smaller solid dot, a finished turn you haven't read is a full dot, and
// everything at rest is a grey ring (StatusDot.tsx draws them).
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/sidebar/workspace-card/surface/StatusIndicator.tsx.
import type { AgentStatus } from "./types.ts";
import type { Phase } from "./board.ts";
import { STANDING_WORD, type Standing } from "./standing.ts";

export type Shape = "spinner" | "question" | "error" | "done" | "idle" | "offline";
/** The color a shape is drawn in: a status color (styles.css `--st-*`). */
export type Tone = "running" | "waiting" | "error" | "done" | "idle" | "merged" | "faint";

export interface Look {
  shape: Shape;
  tone: Tone;
}

const TONE: Record<Shape, Tone> = {
  spinner: "running",
  question: "waiting",
  error: "error",
  done: "done",
  idle: "idle",
  offline: "faint",
};

/** A shape in its usual color. */
export const look = (shape: Shape, tone: Tone = TONE[shape]): Look => ({ shape, tone });

/** A thread's look. `reason` is statusReason(): a turn that ended with an
 *  error reads as gone wrong even though its status is finished. */
export function statusLook(a: { status: AgentStatus; unseen: boolean }, reason?: string | null): Look {
  if (reason === "error") return look("error");
  switch (a.status) {
    case "running":
      return look("spinner");
    case "needs_feedback":
      return look("question");
    case "terminated":
      return look("error");
    case "disconnected":
      return look("offline");
    case "finished":
      return look(a.unseen ? "done" : "idle");
    default:
      return look("idle");
  }
}

/** A dispatched task's look on the board, by its phase, for a row with no
 *  live thread to ask. */
export function phaseLook(phase: Phase): Look {
  switch (phase) {
    case "working":
      return look("spinner");
    case "plan":
    case "waiting":
      return look("question");
    case "blocked":
    case "failed":
    case "stopped":
      return look("error");
    case "finished":
      return look("done");
    case "archived":
    case "gone":
    case "cancelled":
    case "done":
      return look("idle", "faint");
    default:
      return look("idle");
  }
}

/** A dispatched task's dot on the board. Each section says what the phase
 *  alone doesn't: Needs you's held row waits on you, To review's finished
 *  turn is ready, and everything in Done is one settled ring. Otherwise a
 *  live thread shows its own status, and a task without one its phase. */
export function boardLook(
  phase: Phase,
  group: string,
  held: boolean,
  agent: { status: AgentStatus; unseen: boolean } | null,
  reason?: string | null,
): Look {
  if (group === "done") return look("idle", "faint");
  if (group === "review") return look("done");
  if (held || phase === "plan") return look("question");
  return agent ? statusLook(agent, reason) : phaseLook(phase);
}

/** What a thread's dot offers besides its status, when you hover its row. */
export interface DotExtras {
  /** Whether its latest reply waits on you to decide something (Decisions'
   *  read, decisions.ts); null or unset while that isn't known. */
  asks?: boolean | null;
  /** A reply of yours is queued to go when its turn ends. */
  queued?: boolean;
}

/** The one thing a thread's status asks of you, offered on its dot when you
 *  hover its row (DotAction): read the turn you haven't seen, answer what
 *  it's waiting on, or, once it's at rest with nothing left to decide, call
 *  it done (archive it). Null when the status asks nothing. Done waits until
 *  Decisions has read the thread and found nothing open: a thread working,
 *  waiting, failed or with a reply queued is never offered it. */
export function dotAction(
  a: { status: AgentStatus; unseen: boolean; archived: boolean },
  { asks, queued }: DotExtras = {},
): "seen" | "answer" | "done" | null {
  if (a.archived) return null;
  if (a.status === "needs_feedback") return "answer";
  if (a.status !== "finished") return null;
  if (a.unseen) return "seen";
  if (asks) return "answer";
  return asks === false && !queued ? "done" : null;
}

/** The plate a thread is drawn on carries its color in its sand; a small
 *  mark on its edge carries the shape, for the shapes a plate can't show
 *  (a finished unread turn rings the plate instead, and rest is bare). */
export const markedOnPlate = (shape: Shape): boolean => shape === "spinner" || shape === "question" || shape === "error" || shape === "offline";

/** What a thread is doing, as the short coloured word its row's second line
 *  leads with (StateWord.tsx). A word, not a shape, so the sidebar reads
 *  without decoding dots; whether you've read its latest turn is a separate
 *  dot. */
export type StateKind = Standing | "working" | "review" | "failed" | "done" | "new" | "offline";

const STATE_TEXT: Record<StateKind, string> = {
  ...STANDING_WORD,
  working: "Working",
  review: "Ready for review",
  failed: "Failed",
  done: "Done",
  new: "New",
  offline: "Offline",
};

export interface StateExtras {
  /** statusReason(): a turn that ended with an error failed, whatever its status. */
  reason?: string | null;
  /** The state of the pull request on the thread's branch, if it has one. */
  pr?: "open" | "draft" | "merged" | "closed" | null;
  /** Its last reply said ✅ Safe to close. */
  safe?: boolean;
  /** What it says over its status: an open question, a usage limit (standing.ts). */
  standing?: Standing | null;
}

/** The thread's state word. An open question or a usage limit comes first,
 *  before how its last turn ended. At rest it's Ready for review when its branch
 *  has a PR still open (a draft too: the work waits on you either way) or
 *  its last reply said it's safe to close, and Done otherwise; an archived
 *  thread is Done whatever it was doing. */
export function stateWord(a: { status: AgentStatus; archived: boolean }, extras: StateExtras = {}): { kind: StateKind; text: string } {
  const kind = stateKind(a, extras);
  return { kind, text: STATE_TEXT[kind] };
}

function stateKind(a: { status: AgentStatus; archived: boolean }, { reason, pr, safe, standing }: StateExtras): StateKind {
  if (a.archived) return "done";
  if (standing) return standing;
  if (reason === "error") return "failed";
  switch (a.status) {
    case "needs_feedback":
      return "needs";
    case "running":
      return "working";
    case "terminated":
      return "failed";
    case "disconnected":
      return "offline";
    case "fresh":
      return "new";
    default:
      return pr === "open" || pr === "draft" || safe ? "review" : "done";
  }
}
