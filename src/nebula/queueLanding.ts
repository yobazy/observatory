// Prompts on their way into a thread, kept until its turn starts. Typing one
// isn't the same as the thread having it: nebula puts a thread nobody has
// open to sleep within seconds of its turn ending, just when the queue types
// the next prompt in, and a serve that's updated stops with one half sent.
// Such a prompt used to be gone, with its lead told it had been sent. Here
// it's noticed, and queue.ts puts it back. Kept free of the app so its tests
// run under Node.

/** How long a thread that took a prompt has to start its turn. */
export const STARTS_MS = 60_000;
/** One typed longer ago than this isn't sent again: a day-old "go on" could
 *  do harm. */
const STALE_MS = 60 * 60_000;
/** How often one prompt is typed into a thread that closes on it each time. */
export const MOST_SENDS = 3;

/** What of a queued prompt matters here. */
interface Item {
  id: string;
  text: string;
}

interface Row {
  status: string;
  status_changed_at: number;
  alive?: boolean;
  archived?: boolean;
}

export interface Going<T extends Item = Item> {
  item: T;
  agent: string;
  /** Set once it's typed: when, and the thread's status_changed_at then. */
  typed?: { at: number; since: number };
}

/** What became of a prompt on its way: still going, in, back to the queue
 *  (its thread closed before starting on it), or typed into a thread that's
 *  up and hasn't started on it. */
export type Fate = "going" | "in" | "back" | "silent";

export function fateOf(g: Going, a: Row | undefined, now = Date.now()): Fate {
  // Gone or closed for good: there's nothing to send it to.
  if (!a || a.archived) return "in";
  if (!g.typed) return "going";
  if (a.status_changed_at !== g.typed.since || a.status === "running" || a.status === "needs_feedback") return "in";
  if (a.alive === false) return now - g.typed.at < STALE_MS ? "back" : "silent";
  return now - g.typed.at < STARTS_MS ? "going" : "silent";
}

/** What the CLI runs itself, with no turn to tell by whether it did (/clear,
 *  "! npm run deploy", exit): never typed a second time. */
export const isCommand = (text: string): boolean => /^\s*([/!]|(exit|quit|:q)\s*$)/i.test(text);

/** Whether a prompt starts a turn, so its thread's status says it's in: not
 *  one typed mid-turn. */
export const startsTurn = (text: string, a: Row | undefined): boolean => !isCommand(text) && a?.status !== "running" && a?.status !== "needs_feedback";

const KEY = "observatory.queue.going";

/** The prompts on their way from here. `keeps`: this is the copy whose queue
 *  it is, so they're kept for its next run too. */
export class Landing<T extends Item> {
  private all = new Map<string, Going<T>>();
  private keeps = false;

  /** Begin keeping them. What the run before this one never typed, to go back
   *  in its queue; what it did type is looked at as any other is. */
  start(): Going<T>[] {
    this.keeps = true;
    let was: Going<T>[] = [];
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
      if (Array.isArray(raw)) was = raw.filter((g) => g?.item?.id && typeof g.agent === "string");
    } catch {
      // Without storage they last until the app quits.
    }
    for (const g of was) if (g.typed) this.all.set(g.item.id, g);
    this.save();
    return was.filter((g) => !g.typed);
  }

  begin(agent: string, item: T) {
    this.all.set(item.id, { item, agent });
    this.save();
  }

  typed(id: string, since: number) {
    const g = this.all.get(id);
    if (!g) return;
    this.all.set(id, { ...g, typed: { at: Date.now(), since } });
    this.save();
  }

  end(id: string) {
    if (this.all.delete(id)) this.save();
  }

  list(): Going<T>[] {
    return [...this.all.values()];
  }

  private save() {
    if (!this.keeps) return;
    try {
      if (this.all.size) localStorage.setItem(KEY, JSON.stringify([...this.all.values()]));
      else localStorage.removeItem(KEY);
    } catch {
      // As above.
    }
  }
}

/** How long a thread that didn't start is left before it's woken again. */
const AGAIN_MS = [1, 5, 15, 60].map((min) => min * 60_000);

/** Threads that didn't start when woken, and when each is tried again. */
export class Wakes {
  private failed = new Map<string, { n: number; at: number }>();

  due(id: string, now = Date.now()): boolean {
    const f = this.failed.get(id);
    return !f || now - f.at >= AGAIN_MS[Math.min(f.n, AGAIN_MS.length) - 1];
  }
  fail(id: string, now = Date.now()) {
    this.failed.set(id, { n: (this.failed.get(id)?.n ?? 0) + 1, at: now });
  }
  clear(id: string) {
    this.failed.delete(id);
  }
}
