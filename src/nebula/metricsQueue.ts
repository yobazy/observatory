// The events waiting to go to pc (S79), for an app that can be offline: the
// phone keeps them across launches, the web build in memory. Cleaned as
// they come in (metricsSchema.ts), at most `cap` of them, the oldest dropped
// first. A flush takes them in batches; a batch keeps its id until it's sent,
// so one that went but wasn't acknowledged is taken once by the server. Off,
// it holds nothing and sends nothing. Pure, with the clock, the sending and
// the saving handed in, so the tests run it under Node.
import { cleanEvent, sessionId, type MetricEvent } from "./metricsSchema.ts";

export interface Batch {
  batch: string;
  events: MetricEvent[];
}

/** What's kept between launches. */
export interface QueueSaved {
  events: MetricEvent[];
  pending: Batch | null;
}

export interface QueueDeps {
  send(batch: Batch): Promise<void>;
  /** Keep what waits. `now` when a batch was made, sent or dropped: that must
   *  be kept before anything else happens, or a launch after could send its
   *  events again under another id; a new event alone can wait a moment. */
  save?(saved: QueueSaved, now: boolean): void;
  now?(): number;
  random?(): number;
  /** The most it holds (default 2000). */
  cap?: number;
  /** The most in one batch (default 200). */
  batchMax?: number;
}

export class MetricsQueue {
  private events: MetricEvent[] = [];
  private pending: Batch | null = null;
  private on = true;
  private busy: Promise<boolean> | null = null;
  private readonly deps: QueueDeps;
  private readonly cap: number;
  private readonly batchMax: number;

  constructor(deps: QueueDeps) {
    this.deps = deps;
    this.cap = deps.cap ?? 2000;
    this.batchMax = deps.batchMax ?? 200;
  }

  private now = () => (this.deps.now ?? Date.now)();

  /** Take back what a launch before kept, cleaned again. */
  restore(saved: QueueSaved | null | undefined) {
    if (!saved || !this.on) return;
    const now = this.now();
    const clean = (es: unknown) => (Array.isArray(es) ? es.map((e) => cleanEvent(e, now)).filter((e): e is MetricEvent => !!e) : []);
    const pending = saved.pending && typeof saved.pending.batch === "string" ? { batch: saved.pending.batch, events: clean(saved.pending.events) } : null;
    this.pending = pending?.events.length ? pending : this.pending;
    this.events = [...clean(saved.events), ...this.events];
    this.trim();
  }

  /** Off drops everything at once and takes nothing more until it's on again. */
  setOn(on: boolean) {
    this.on = on;
    if (!on) {
      this.events = [];
      this.pending = null;
      this.save();
    }
  }

  get isOn() {
    return this.on;
  }

  /** How many wait, a batch on its way included. */
  get size() {
    return this.events.length + (this.pending?.events.length ?? 0);
  }

  push(raw: MetricEvent) {
    if (!this.on) return;
    const ev = cleanEvent(raw, this.now());
    if (!ev) return;
    this.events.push(ev);
    this.save(this.trim());
  }

  /** Send what waits, a batch at a time. Resolves true when all of it went,
   *  false when a send failed (what's left waits for the next flush). */
  flush(): Promise<boolean> {
    if (this.busy) return this.busy;
    const run = async () => {
      while (this.on && (this.pending || this.events.length)) {
        if (!this.pending) {
          this.pending = { batch: `b${sessionId(this.deps.random)}${sessionId(this.deps.random)}`, events: this.events.splice(0, this.batchMax) };
          this.save();
        }
        const sending = this.pending;
        try {
          await this.deps.send(sending);
        } catch {
          return false;
        }
        // Turned off, or trimmed past the cap, while it went.
        if (this.pending === sending) this.pending = null;
        this.save();
      }
      return true;
    };
    const busy = run().finally(() => {
      if (this.busy === busy) this.busy = null;
    });
    this.busy = busy;
    return busy;
  }

  /** Past the cap the oldest go: a batch waiting to be sent is the oldest. */
  private trim(): boolean {
    if (this.size <= this.cap) return false;
    const dropped = !!this.pending;
    this.pending = null;
    if (this.events.length > this.cap) this.events = this.events.slice(this.events.length - this.cap);
    return dropped;
  }

  private save(now = true) {
    this.deps.save?.({ events: this.events, pending: this.pending }, now);
  }
}
