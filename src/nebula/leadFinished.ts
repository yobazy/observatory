// Whether a thread that shows finished really finished a turn (S17's
// `finished` event). nebula doesn't hear a Codex thread's hooks, so its
// status can come from what the app reads off its terminal
// (programStatusWatch.ts): a report missed there leaves an older "idle"
// standing, and the thread shows finished mid-turn, or finishes the same
// turn again as that reading comes and goes. Codex's own log says when a
// turn starts and ends (turns.rs), so the lead hears `finished` by that.
// Kept free of the app so its tests run under plain Node.

/** A thread's latest turn, as its log has it. `open` is only known for Codex. */
export interface LoggedTurn {
  number: number;
  open?: boolean | null;
}

/** What to do with a `finished` event: tell the lead, hold it until the turn
 *  ends (`wait`), or drop it, its turn's end having been told already
 *  (`told`, the number of the last turn that was). A thread whose log says
 *  nothing of it is taken at its word. */
export function finishedNews(turn: LoggedTurn | null, told: number | undefined): "tell" | "wait" | "drop" {
  if (!turn || typeof turn.open !== "boolean") return "tell";
  if (turn.open) return "wait";
  return turn.number === told ? "drop" : "tell";
}
