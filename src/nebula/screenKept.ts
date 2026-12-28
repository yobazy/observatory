// Screens kept up to date between reads, for CLIs that draw full screen and
// redraw only what changes. Claude Code draws "Do you want to proceed?" and
// its choices once for a whole run of permission prompts, then only what
// differs in each. Read from the end of its output alone, such a prompt was a
// few loose words once that first drawing was further back, and its thread
// stayed "Working" with nobody told. So its screen starts from all nebula
// holds (screen_history.rs), and each read adds what came since. Kept free of
// the app, with the xterm passed in, so its tests run under Node.
import type { Terminal } from "@xterm/xterm";
import { played, screenRows } from "./replay.ts";
import { SCROLLBACK } from "./tallPrompt.ts";

/** A stretch of output, up to position `end_seq`, and the terminal's size. */
export interface History {
  end_seq: number;
  cols: number;
  rows: number;
  data: Uint8Array;
}

type Term = Pick<Terminal, "write" | "buffer" | "dispose" | "resize" | "cols" | "rows">;
type Make = (opts: { cols: number; rows: number; scrollback: number; allowProposedApi: boolean }) => Term;

/** Screens kept at once; past this the one read longest ago goes. */
const MOST = 64;
/** Moves to a row and column of the screen: this many in a stretch of output
 *  is a CLI that draws in place. Others move from where the cursor is. */
const MOVES = 5;
/** The last bytes played into a screen, held to know its output again by. */
const HELD = 48_000;
/** How many of them a read has to share with it. */
const SHARED = 1_000;

export function drawsInPlace(data: Uint8Array): boolean {
  // A character a byte, without TextDecoder: the phone's has no latin1.
  let text = "";
  for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
  // eslint-disable-next-line no-control-regex
  const move = /\x1b\[\d+;\d+H/g;
  let n = 0;
  while (n < MOVES && move.test(text)) n++;
  return n === MOVES;
}

interface Kept {
  term: Term;
  /** Where what it played ends, and the last of that. */
  end: number;
  last: Uint8Array;
}

/** Whether `tail` is more of what `k` played. A restarted CLI counts from 0
 *  again, so its positions can fit where its bytes don't. */
function sameRun(k: Kept, tail: Pick<History, "end_seq" | "data">): boolean {
  const lastAt = k.end - k.last.length;
  const tailAt = tail.end_seq - tail.data.length;
  const from = Math.max(lastAt, tailAt);
  const to = Math.min(k.end, tail.end_seq);
  if (to - from < SHARED) return false;
  for (let n = from; n < to; n++) if (k.last[n - lastAt] !== tail.data[n - tailAt]) return false;
  return true;
}

/** `history` gives all that's held of a thread's output, null with no live terminal. */
export function createKept(make: Make, history: (id: string) => Promise<History | null>) {
  const kept = new Map<string, Kept>();
  /** The read under way for each thread: the next waits for it. */
  const turns = new Map<string, Promise<unknown>>();

  function drop(id: string) {
    kept.get(id)?.term.dispose();
    kept.delete(id);
  }

  async function look(id: string, tail: Omit<History, "cols" | "rows"> & { cols?: number; rows?: number }, max: number, unwrap: boolean, fresh: boolean) {
    // All of it is here, or it says too little of the screen it's drawn for.
    if (tail.data.length < max || !tail.cols || !tail.rows) {
      drop(id);
      return null;
    }
    let k = kept.get(id);
    if (k && (fresh || !sameRun(k, tail))) {
      drop(id);
      k = undefined;
    }
    if (!k) {
      if (!drawsInPlace(tail.data)) return null;
      const all = await history(id);
      if (!all) throw new Error("It has no live terminal.");
      const term = make({ cols: all.cols, rows: all.rows, scrollback: SCROLLBACK, allowProposedApi: true });
      k = { term, end: all.end_seq, last: all.data.slice(-HELD) };
      kept.set(id, k);
      await played(term, all.data);
    } else {
      if (k.term.cols !== tail.cols || k.term.rows !== tail.rows) k.term.resize(tail.cols, tail.rows);
      if (k.end < tail.end_seq) {
        const more = tail.data.subarray(k.end - tail.end_seq);
        k.end = tail.end_seq;
        k.last = tail.data;
        await played(k.term, more);
      }
    }
    // Its CLI ended while this was drawn: that screen is gone, not kept.
    if (kept.get(id) !== k) throw new Error("Its terminal ended.");
    // Last in the map is the one just read.
    kept.delete(id);
    kept.set(id, k);
    if (kept.size > MOST) drop(kept.keys().next().value!);
    return screenRows(k.term, k.term.rows, unwrap);
  }

  return {
    drop,
    /** The thread's screen, given the last `max` bytes of its output; null
     *  when those are enough to read it from. Throws when they aren't and the
     *  rest can't be had. `fresh`: from all that's held now, whatever was kept. */
    read(id: string, tail: Parameters<typeof look>[1], max: number, unwrap = false, fresh = false): Promise<string[] | null> {
      const turn = (turns.get(id) ?? Promise.resolve()).catch(() => {}).then(() => look(id, tail, max, unwrap, fresh));
      turns.set(id, turn);
      const done = () => void (turns.get(id) === turn && turns.delete(id));
      turn.then(done, done);
      return turn;
    },
  };
}
