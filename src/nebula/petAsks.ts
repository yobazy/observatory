// What you asked from the pet's box, and what came back (S157): kept until
// you put it away or open it, over a restart too, so an answer is never only
// a bubble that was gone when you looked. The reading and matching here is
// pure; CornerPet.tsx watches the threads.

export interface Asked {
  agentId: string;
  text: string;
  /** When, in ms. */
  at: number;
  /** The log's last entry when it went; -1 when it couldn't be read. */
  after: number;
  answer?: string;
  /** The answer was on show in the box. */
  seen?: boolean;
}

const KEY = "observatory.cornerPet.asked";
/** An answer that hasn't come in this long won't be taken for one. */
const WAIT_MS = 12 * 60 * 60 * 1000;
const MOST = 6;

type Said = { n: number; kind: string; text: string; at: number };

/** The answer to `asked` in its thread's log: the last thing said after your
 *  words and before anything else you said. Null until it's there, so the
 *  end of a turn it was busy with isn't taken for it. Your words are found by
 *  their place in the log, as another machine's clock may be off; a session
 *  started over numbers from 0, so there it's by time. */
export function answerTo(entries: readonly Said[], asked: Pick<Asked, "text" | "at" | "after">): string | null {
  const last = entries[entries.length - 1]?.n ?? -1;
  const over = last <= asked.after;
  const from = entries.findIndex((e) => e.kind === "you" && (over || asked.after < 0 ? e.at * 1000 >= asked.at - 5_000 : e.n > asked.after) && e.text.includes(asked.text));
  if (from < 0) return null;
  let said: string | null = null;
  for (const e of entries.slice(from + 1)) {
    if (e.kind === "you") break;
    if (e.kind === "claude" && e.text.trim()) said = e.text.trim();
  }
  return said;
}

/** The ones kept from last time, but for those too old to be answered. */
export function readAsks(raw: string | null, now = Date.now()): Asked[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    return (Array.isArray(list) ? (list as Asked[]) : [])
      .filter((a) => a && typeof a.agentId === "string" && typeof a.text === "string" && typeof a.at === "number" && typeof a.after === "number" && (a.answer || now - a.at < WAIT_MS))
      .slice(-MOST);
  } catch {
    return [];
  }
}

export const loadAsks = (): Asked[] => {
  try {
    return readAsks(localStorage.getItem(KEY));
  } catch {
    return [];
  }
};

export function keepAsks(list: readonly Asked[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MOST)));
  } catch {
    // Kept while the app runs.
  }
}
