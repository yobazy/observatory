// What the Decisions tab (decisions.ts) reads of each thread: only its
// messages, only the newest few the first time, and after that only what
// came since. A card needs its latest reply, what set it off and the turns
// just before (decisions left open there); the whole log, steps and all,
// can be half a MB, and reading every listed thread's on a slow link kept
// the machine's socket from answering its pings (S84's hang). A server that
// cuts reads to the tail says `last` back (transcript.rs). An older one
// sends everything from `from` on, in one message that on a slow link
// outlasts the socket's deadline, so its tail is found with `from` alone:
// asked from past the end, it says how many entries it dropped (and with
// any dropped, where the end is), then from a little before the end, and
// further back only while too few messages came. What each thread waits on
// is kept by its newest message, so nothing is parsed again until that
// moves. Free of React Native: the tests drive it through the real
// connection.
import type { Agent } from "@shared/nebula/types";
import type { Entry, Transcript } from "@shared/nebula/transcript";
import { leadFrom } from "@shared/nebula/leadWaiting";
import { LEAD_LAST, READ_LAST, waitingFrom, type Waiting } from "@shared/nebula/waiting";

/** Messages asked for on a thread's first read, and at most after a gap. */
export const TAIL = READ_LAST;
/** Messages kept per thread as more come in. */
export const KEEP = 40;

export type ReadFn = (hostId: string, agent: Agent, from: number | null, win: { last: number; talk: boolean }) => Promise<Transcript | null>;

const talk = (e: Entry) => e.kind === "you" || e.kind === "claude";

/** Past any thread's end: the answer is empty, says what was dropped and
 *  whether the server cuts to the tail. */
export const PAST_END = 2 ** 31;
/** Entries a server keeps of a thread (transcript.rs, MAX_ENTRIES): with
 *  any dropped, the end is exactly this far past the first kept. */
const SERVER_KEEPS = 600;
/** On an older server, how far back from the end each try reads. */
const BACK = [12, 24, 48, 96, 192, 384];
/** Messages enough from an older server: the reply, what set it off, and
 *  the turn before. */
const ENOUGH = 4;

interface Held {
  session: string;
  /** Its messages, oldest first: the newest KEEP read so far. */
  entries: Entry[];
}

interface Parsed {
  status: string;
  last: number;
  count: number;
  w: Waiting | null;
}

export class ThreadReads {
  private held = new Map<string, Held>();
  private parsed = new Map<string, Parsed>();
  /** By machine: its server cuts reads to the tail (true) or sends the
   *  whole log (false, an older one); unknown before it first answers. */
  readonly tails = new Map<string, boolean>();

  constructor(private read: ReadFn) {}

  /** What `agent` (by threadKey `key`) waits on, reading only what's new;
   *  undefined when it can't be read. `changed`: its status moved since the
   *  last read, so the newest message held is asked for again too, to
   *  catch a log that was started over. `lead`: a project's lead, by what's
   *  open on its desk, for which all its machine keeps is read once. */
  async waiting(hostId: string, key: string, agent: Agent, changed: boolean, lead = false): Promise<Waiting | null | undefined> {
    const entries = await this.messages(hostId, key, agent, changed, lead);
    if (!entries) return undefined;
    const top = entries.at(-1)?.n ?? -1;
    const p = this.parsed.get(key);
    if (p && p.status === agent.status && p.last === top && p.count === entries.length) return p.w;
    const w = (lead ? leadFrom : waitingFrom)(agent, entries);
    this.parsed.set(key, { status: agent.status, last: top, count: entries.length, w });
    return w;
  }

  /** The thread's messages as now held, after reading what's new. */
  private async messages(hostId: string, key: string, agent: Agent, changed: boolean, lead: boolean, again = false): Promise<Entry[] | null> {
    const [tail, keep] = lead ? [LEAD_LAST, LEAD_LAST] : [TAIL, KEEP];
    const session = agent.session_id ?? "";
    const had = this.held.get(key);
    const prev = had && had.session === session ? had.entries : [];
    const anchor = prev.at(-1);
    if (!anchor) {
      const got = await this.tail(hostId, agent, lead);
      if (got) this.held.set(key, { session, entries: got.slice(-keep) });
      return got && got.slice(-keep);
    }
    const from = changed ? anchor.n : anchor.n + 1;
    const t = await this.read(hostId, agent, from, { last: tail, talk: true });
    if (!t) return null;
    const cuts = t.last !== undefined;
    this.tails.set(hostId, cuts);
    const got = t.entries.filter(talk);
    let next: Entry[];
    if (changed && got[0]?.n === anchor.n && got[0].text === anchor.text) next = [...prev.slice(0, -1), ...got];
    else if (got.length && got[0].n > anchor.n && !(changed && !cuts)) {
      // More came than the tail holds: what's read replaces what was held.
      // Otherwise (nothing held after the anchor was cut) it follows on.
      next = cuts && got.length >= tail ? got : [...prev, ...got];
    } else if (!changed) next = prev;
    else {
      // The message held last isn't where it was: the log was started over.
      if (again) return null;
      this.held.delete(key);
      return this.messages(hostId, key, agent, changed, lead, true);
    }
    const kept = next.slice(-keep);
    this.held.set(key, { session, entries: kept });
    return kept;
  }

  /** A thread's newest messages, read for the first time. */
  private async tail(hostId: string, agent: Agent, lead: boolean): Promise<Entry[] | null> {
    const win = { last: lead ? LEAD_LAST : TAIL, talk: true };
    let dropped = 0;
    if (this.tails.get(hostId) === undefined) {
      const t = await this.read(hostId, agent, PAST_END, win);
      if (!t) return null;
      this.tails.set(hostId, t.last !== undefined);
      dropped = t.dropped;
    } else if (!this.tails.get(hostId)) {
      const t = await this.read(hostId, agent, PAST_END, win);
      if (!t) return null;
      dropped = t.dropped;
    }
    if (this.tails.get(hostId)) {
      const t = await this.read(hostId, agent, null, win);
      return t && t.entries.filter(talk);
    }
    // An older server: back from the end until enough messages came.
    const end = dropped + SERVER_KEEPS;
    for (const back of lead ? [end] : [...BACK, end]) {
      const from = Math.max(dropped, end - back);
      const t = await this.read(hostId, agent, from, win);
      if (!t) return null;
      const got = t.entries.filter(talk);
      if (got.length >= ENOUGH || from === dropped) return got;
    }
    return null;
  }

  /** A thread's messages as last read, oldest first (Tasks' rows, S96). */
  latest(key: string): readonly Entry[] | undefined {
    return this.held.get(key)?.entries;
  }

  /** Drop what's held for threads no longer around (by threadKey). */
  keepOnly(keys: ReadonlySet<string>) {
    for (const k of [...this.held.keys()]) if (!keys.has(k)) this.held.delete(k);
    for (const k of [...this.parsed.keys()]) if (!keys.has(k)) this.parsed.delete(k);
  }
}

/** `each` of `items`, `lanes` at a time, in order; none started once
 *  `held()` says so. False when held back before the end. */
export async function inLanes<T>(items: readonly T[], lanes: number, held: () => boolean, each: (item: T) => Promise<void>): Promise<boolean> {
  const queue = [...items];
  let whole = true;
  const lane = async () => {
    for (let it = queue.shift(); it !== undefined; it = queue.shift()) {
      if (held()) {
        whole = false;
        return;
      }
      await each(it);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(lanes, queue.length)) }, lane));
  return whole;
}
