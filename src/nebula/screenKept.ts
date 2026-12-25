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

export function drawsInPlace(data: Uint8Array): boolean {
  const text = new TextDecoder("latin1").decode(data);
  // eslint-disable-next-line no-control-regex
  const move = /\x1b\[\d+;\d+H/g;
  let n = 0;
  while (n < MOVES && move.test(text)) n++;
  return n === MOVES;
}

/** `history` gives all that's held of a thread's output, null with no live terminal. */
export function createKept(make: Make, history: (id: string) => Promise<History | null>) {
  const kept = new Map<string, { term: Term; end: number }>();
  /** The read under way for each thread: the next waits for it. */
  const turns = new Map<string, Promise<unknown>>();

  function drop(id: string) {
    kept.get(id)?.term.dispose();
    kept.delete(id);
  }

  async function look(id: string, tail: Omit<History, "cols" | "rows"> & { cols?: number; rows?: number }, max: number, unwrap: boolean) {
    // All of it is here, or it says too little of the screen it's drawn for.
    if (tail.data.length < max || !tail.cols || !tail.rows) {
      drop(id);
      return null;
    }
    let k = kept.get(id);
    const start = tail.end_seq - tail.data.length;
    // An earlier read can end later than this one. Far later is another run
    // of the CLI, which counts from 0.
    if (k && (k.end < start || k.end > tail.end_seq + max)) {
      drop(id);
      k = undefined;
    }
    if (!k) {
      if (!drawsInPlace(tail.data)) return null;
      const all = await history(id);
      if (!all) return null;
      const term = make({ cols: all.cols, rows: all.rows, scrollback: SCROLLBACK, allowProposedApi: true });
      k = { term, end: all.end_seq };
      await played(term, all.data);
    } else {
      if (k.term.cols !== tail.cols || k.term.rows !== tail.rows) k.term.resize(tail.cols, tail.rows);
      if (k.end < tail.end_seq) {
        const from = k.end - start;
        k.end = tail.end_seq;
        await played(k.term, tail.data.subarray(from));
      }
    }
    // Last in the map is the one just read.
    kept.delete(id);
    kept.set(id, k);
    if (kept.size > MOST) drop(kept.keys().next().value!);
    return screenRows(k.term, k.term.rows, unwrap);
  }

  return {
    drop,
    /** The thread's screen, given the last `max` bytes of its output; null
     *  when those are enough to read it from. */
    read(id: string, tail: Parameters<typeof look>[1], max: number, unwrap = false): Promise<string[] | null> {
      const turn = (turns.get(id) ?? Promise.resolve()).catch(() => {}).then(() => look(id, tail, max, unwrap));
      turns.set(id, turn);
      const done = () => void (turns.get(id) === turn && turns.delete(id));
      turn.then(done, done);
      return turn;
    },
  };
}
