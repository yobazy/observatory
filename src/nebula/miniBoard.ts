// The pop-out mini board: a small window, always on top, with three lanes
// (needs you, working, done) of every thread across projects. The main
// window projects its own state into the lanes and sends them over (no
// second copy of the data, no second connection to nebula); a click on a
// card asks the main window to open that thread. This is the pure part:
// which lane a thread goes in, what its card says, and the order. Kept free
// of the app so its tests run under plain Node.
//
// Lanes follow Orca's agent board (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/dashboard/board/agent-board-projection.ts
import type { AgentStatus } from "./types";

export type Lane = "needs" | "working" | "done";
export const LANES: { id: Lane; label: string }[] = [
  { id: "needs", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "done", label: "Done" },
];

/** The most cards a lane shows. */
export const MAX_CARDS = 30;

export interface BoardThread {
  id: string;
  name: string;
  project: string;
  status: AgentStatus;
  status_changed_at: number;
  unseen: boolean;
  archived: boolean;
  /** Its one line: what its CLI said it's doing, what it needs, or its last prompt. */
  line: string | null;
  /** Why it's waiting, in words ("needs permission"), when known. */
  reason?: string | null;
}

export interface BoardCard {
  id: string;
  project: string;
  thread: string;
  line: string;
  at: number;
  reason?: string;
}

export type Board = Record<Lane, BoardCard[]> & { at: number };

/** The lane a thread goes in, or null when it's at rest and seen. */
export function laneOf(t: Pick<BoardThread, "status" | "unseen" | "archived">): Lane | null {
  if (t.archived) return null;
  if (t.status === "needs_feedback") return "needs";
  if (t.status === "running") return "working";
  // Done stays on the board until you've seen it.
  if (t.status === "finished" && t.unseen) return "done";
  return null;
}

const oneLine = (s: string, max = 110) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** The board for these threads: each lane newest change first. */
export function projectBoard(threads: BoardThread[], now: number): Board {
  const board: Board = { needs: [], working: [], done: [], at: now };
  for (const t of threads) {
    const lane = laneOf(t);
    if (!lane) continue;
    board[lane].push({
      id: t.id,
      project: t.project,
      thread: t.name,
      line: oneLine(t.line ?? ""),
      at: t.status_changed_at,
      ...(t.reason ? { reason: t.reason } : {}),
    });
  }
  for (const l of LANES) board[l.id] = board[l.id].sort((a, b) => b.at - a.at).slice(0, MAX_CARDS);
  return board;
}

/** The board window's size and place, as saved (logical pixels); null when
 *  it isn't one a window can take. */
export function boardBounds(raw: unknown): { x: number; y: number; width: number; height: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Record<string, unknown>;
  const nums = [b.x, b.y, b.width, b.height];
  if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const width = Math.round(b.width as number);
  const height = Math.round(b.height as number);
  if (width < 240 || height < 260 || width > 4000 || height > 4000) return null;
  return { x: Math.round(b.x as number), y: Math.round(b.y as number), width, height };
}

export const DEFAULT_BOUNDS = { width: 340, height: 540 };
/** Where the board window was last, in localStorage (both windows share it). */
export const BOUNDS_KEY = "observatory.boardBounds";
