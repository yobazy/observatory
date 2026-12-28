// What Home has sent (S172): a task is held a few seconds before it starts,
// so Undo means nothing ran, and then shown with how it went. The words are
// kept on this device until it has started: the app closed meanwhile, they
// come back to the box. The Mac and the phone share this; each hands in how
// it starts a task and where it keeps things.

/** How long Undo is there. */
export const HOLD_MS = 5000;
/** Finished rows kept under the box. */
export const SHOWN = 4;

export type OutState = "held" | "starting" | "started" | "failed";

export interface Out<H> {
  id: string;
  /** As typed, for Undo and for a failure. */
  text: string;
  /** Where it goes, in words: the project's name. */
  where: string;
  how: H;
  state: OutState;
  /** Open the thread once it's there. */
  open: boolean;
  /** Why it failed, or where it waits. */
  note?: string;
  /** Failed with no answer: it may have started all the same (the error's `maybe`). */
  maybe?: boolean;
  /** Starting, but its machine is out of reach: nothing has been asked of it. */
  waits?: boolean;
  /** When it was sent. */
  since?: number;
  /** The thread it started; none when it waits in line for its machine. */
  thread?: string;
}

export interface OutDeps<H> {
  start(o: Out<H>): Promise<{ thread: string | null; note: string }>;
  /** Started, with a thread. */
  opened?(o: Out<H>, thread: string): void;
  /** Couldn't start, and why. */
  failed?(o: Out<H>, why: string): void;
  /** Keep the words not started yet; none left is an empty list. `list`: everything as it stands. */
  keep(texts: string[], list: readonly Out<H>[]): void;
  after(ms: number, f: () => void): () => void;
}

export class HomeOut<H> {
  private list: readonly Out<H>[] = [];
  private readonly timers = new Map<string, () => void>();
  private readonly going = new Map<Promise<void>, string>();
  private readonly subs = new Set<() => void>();
  private seq = 0;
  private readonly deps: OutDeps<H>;

  constructor(deps: OutDeps<H>) {
    this.deps = deps;
  }

  /** Newest first. */
  get current(): readonly Out<H>[] {
    return this.list;
  }

  subscribe = (f: () => void): (() => void) => {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  };

  /** Send it: held for Undo, or at once when you asked to see it open. */
  send(o: { text: string; where: string; how: H; open?: boolean }): string {
    const id = `h${++this.seq}`;
    const item: Out<H> = { id, text: o.text, where: o.where, how: o.how, open: !!o.open, state: "held", since: Date.now() };
    const old = this.list.filter((x) => x.state === "started").slice(SHOWN - 1);
    this.set([item, ...this.list.filter((x) => !old.includes(x))]);
    if (item.open) void this.go(id);
    else this.timers.set(id, this.deps.after(HOLD_MS, () => void this.go(id)));
    return id;
  }

  /** Rows from before the app closed, under this run's: one held counts down again. */
  restore(rows: readonly Omit<Out<H>, "id" | "open" | "thread">[]) {
    const back = rows.map((r): Out<H> => ({ ...r, id: `h${++this.seq}`, open: false }));
    this.set([...this.list, ...back]);
    for (const o of back) if (o.state === "held") this.timers.set(o.id, this.deps.after(HOLD_MS, () => void this.go(o.id)));
  }

  /** What its start has found out. */
  change(id: string, p: Partial<Pick<Out<H>, "waits" | "how">>) {
    this.patch(id, p);
  }

  /** Start one that failed again, at once. */
  again(id: string): Promise<void> {
    if (this.list.find((x) => x.id === id)?.state !== "failed") return Promise.resolve();
    this.patch(id, { state: "held", note: undefined, maybe: undefined });
    return this.go(id);
  }

  /** Take back one that hasn't started, or one that couldn't: its words. */
  takeBack(id: string): string | null {
    const o = this.list.find((x) => x.id === id);
    if (!o || (o.state !== "held" && o.state !== "failed" && !o.waits)) return null;
    this.stop(id);
    this.set(this.list.filter((x) => x.id !== id));
    return o.text;
  }

  /** Start it now rather than when its hold ends. */
  go(id: string): Promise<void> {
    const p = this.run(id).finally(() => void this.going.delete(p));
    this.going.set(p, id);
    return p;
  }

  private async run(id: string): Promise<void> {
    const o = this.list.find((x) => x.id === id);
    if (o?.state !== "held") return;
    this.stop(id);
    this.patch(id, { state: "starting" });
    try {
      const { thread, note } = await this.deps.start(o);
      this.patch(id, { state: "started", note, ...(thread ? { thread } : {}) });
      if (thread && o.open) this.deps.opened?.(o, thread);
    } catch (e) {
      // Taken back while it waited.
      if (!this.list.some((x) => x.id === id)) return;
      const why = e instanceof Error ? e.message : String(e);
      const maybe = !!(e as { maybe?: boolean } | null)?.maybe;
      this.patch(id, { state: "failed", note: why, maybe, waits: undefined });
      this.deps.failed?.({ ...o, maybe }, why);
    }
  }

  /** Start everything held: the phone is being put away, and may not get to
   *  it later. Done once nothing is starting; null when nothing is. One that
   *  waits for its machine isn't waited for. */
  hurry(): Promise<void> | null {
    for (const o of this.list) if (o.state === "held") void this.go(o.id);
    const now = [...this.going].filter(([, id]) => !this.list.find((o) => o.id === id)?.waits).map(([p]) => p);
    return now.length ? Promise.all(now).then(() => undefined) : null;
  }

  /** Put a row away. One still to start stays. */
  dismiss(id: string) {
    this.set(this.list.filter((x) => x.id !== id || x.state === "held" || x.state === "starting"));
  }

  private stop(id: string) {
    this.timers.get(id)?.();
    this.timers.delete(id);
  }

  private patch(id: string, p: Partial<Out<H>>) {
    this.set(this.list.map((x) => (x.id === id ? { ...x, ...p } : x)));
  }

  private set(list: readonly Out<H>[]) {
    this.list = list;
    // Back in the box they only wait to be sent again, so one still starting
    // is kept too: seen twice is better than lost.
    this.deps.keep(list.filter((x) => x.state !== "started").map((x) => x.text), list);
    this.subs.forEach((f) => f());
  }
}

/** The box's words with others put back: neither is lost. */
export const putBack = (box: string, text: string) => (box.trim() ? `${text}\n\n${box}` : text);

/** What was kept for next time: the draft, with anything not started. */
export function readKept(raw: string | null): string {
  try {
    const v = JSON.parse(raw ?? "{}") as { draft?: unknown; waiting?: unknown } | null;
    const waiting = Array.isArray(v?.waiting) ? v.waiting.filter((x): x is string => typeof x === "string" && !!x.trim()) : [];
    return waiting.reduce((box, text) => putBack(box, text), typeof v?.draft === "string" ? v.draft : "");
  } catch {
    return "";
  }
}
