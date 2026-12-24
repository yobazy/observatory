// Home's usage counts (S192): how long a question took you, how it was
// answered and what got in the way. Durations are your own time with the
// question on screen: away from Home, the window behind another or a minute
// without a key or a move doesn't count, and is told apart as waiting. Each
// question counts once, across restarts and however often it's shown. Only
// tokens and times leave here; which question it was stays on this machine,
// scrambled. Off (Settings › Privacy), nothing is kept or noted. Pure, tested
// in tests/homeDecideMetrics.test.mjs.
import type { MetricFields, MetricKind } from "../metricsSchema.ts";

export type Via = "visual" | "text";

interface Timed {
  /** First shown, epoch ms. */
  since: number;
  /** Your time on it so far. */
  active: number;
  via: Via;
  /** What's been counted for it. */
  done: string[];
  /** Its thread was opened. */
  thread?: boolean;
}

/** Without a key or a move for this long, you're not at it. */
export const IDLE_MS = 60_000;
const KEEP = 300;

/** A question's name, scrambled: enough to know it again. */
export function scrambled(key: string): string {
  let a = 0x811c9dc5;
  let b = 0x1234567;
  for (let i = 0; i < key.length; i++) {
    a = Math.imul(a ^ key.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ key.charCodeAt(i), 0x85ebca6b);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

export interface ClockPorts {
  on(): boolean;
  track(k: MetricKind, n: string, fields?: MetricFields): void;
  now(): number;
  load(): string | null;
  save(raw: string): void;
}

export class HubClock {
  private readonly io: ClockPorts;
  private all: Record<string, Timed>;
  /** The question on screen, and since when its time counts. */
  private at: { id: string; from: number; seen: number } | null = null;
  private present = true;

  constructor(io: ClockPorts) {
    this.io = io;
    this.all = read(io.load());
  }

  /** `key` is on screen, or nothing is. `via` null: Home can't take its answer. */
  show(key: string | null, via: Via | null) {
    const id = key && via ? scrambled(key) : null;
    if (this.at?.id === id) return;
    this.pause();
    this.at = null;
    if (!id || !via || !this.allowed()) return;
    this.all[id] ??= { since: this.io.now(), active: 0, via, done: [] };
    this.at = { id, from: this.present ? this.io.now() : 0, seen: this.io.now() };
    this.once(id, "review", () => this.io.track("action", "home.review", { ok: true, via }));
    this.keep();
  }

  /** A key or a move: you're here. */
  touch() {
    if (!this.at) return;
    const now = this.io.now();
    if (this.at.from && now - this.at.seen > IDLE_MS) {
      this.bank(this.at.seen + IDLE_MS);
      this.at.from = now;
    }
    this.at.seen = now;
  }

  /** The window came to the front, or left it. */
  here(present: boolean) {
    if (present === this.present) return;
    this.present = present;
    if (!present) this.pause();
    else if (this.at) this.at = { ...this.at, from: this.io.now(), seen: this.io.now() };
    this.keep();
  }

  /** The first option you picked on it. */
  picked(key: string) {
    const t = this.of(key);
    if (t) this.once(scrambled(key), "pick", () => this.io.track("timing", "home.first_pick", { ms: this.active(key), via: t.via }));
  }

  /** Its answer arrived: your time on it, and the rest of the time it waited. */
  sent(key: string) {
    const t = this.of(key);
    if (!t) return;
    this.once(scrambled(key), "sent", () => {
      const ms = this.active(key);
      const from = t.thread ? "thread" : "home";
      this.io.track("timing", "home.sent", { ms, via: t.via, from });
      this.io.track("timing", "home.waited", { ms: Math.max(0, this.io.now() - t.since - ms), via: t.via });
    });
  }

  /** Its thread was opened, at `at`, after it was shown and before it was answered. */
  thread(key: string, at = this.io.now()) {
    const t = this.of(key);
    if (!t || t.done.includes("sent") || at < t.since) return;
    t.thread = true;
    this.keep();
  }

  /** Something that counts once a question ("once" says once per what). */
  count(key: string, n: string, fields: MetricFields = {}, per = "") {
    if (!this.allowed()) return;
    const id = scrambled(key);
    this.all[id] ??= { since: this.io.now(), active: 0, via: "text", done: [] };
    this.once(id, `${n}${per}`, () => this.io.track("action", n, { ok: true, ...fields }));
  }

  /** Something that counts each time. */
  note(n: string, fields: MetricFields = {}) {
    if (this.allowed()) this.io.track("action", n, { ok: true, ...fields });
  }

  /** Your time on `key` so far. */
  active(key: string): number {
    const id = scrambled(key);
    return Math.round((this.all[id]?.active ?? 0) + (this.at?.id === id ? this.running() : 0));
  }

  private of = (key: string) => (this.allowed() ? this.all[scrambled(key)] : undefined);

  /** Turned off, what was kept goes too: half a question's time is no count. */
  private allowed(): boolean {
    if (this.io.on()) return true;
    if (this.at || Object.keys(this.all).length) {
      this.all = {};
      this.at = null;
      this.io.save("{}");
    }
    return false;
  }

  private running(): number {
    if (!this.at?.from) return 0;
    return Math.max(0, Math.min(this.io.now(), this.at.seen + IDLE_MS) - this.at.from);
  }

  private bank(to: number) {
    const t = this.at && this.all[this.at.id];
    if (t && this.at!.from) t.active += Math.max(0, to - this.at!.from);
  }

  private pause() {
    if (!this.at) return;
    this.bank(Math.min(this.io.now(), this.at.seen + IDLE_MS));
    this.at.from = 0;
    if (this.allowed()) this.keep();
  }

  private once(id: string, what: string, f: () => void) {
    const t = this.all[id];
    if (!t || t.done.includes(what)) return;
    t.done.push(what);
    f();
    this.keep();
  }

  private keep() {
    const all = Object.entries(this.all);
    if (all.length > KEEP) this.all = Object.fromEntries(all.sort(([, a], [, b]) => b.since - a.since).slice(0, KEEP));
    this.io.save(JSON.stringify(this.all));
  }
}

function read(raw: string | null): Record<string, Timed> {
  try {
    const got: unknown = JSON.parse(raw ?? "{}");
    if (!got || typeof got !== "object" || Array.isArray(got)) return {};
    return Object.fromEntries(Object.entries(got as Record<string, Timed>).filter(([, t]) => typeof t?.since === "number" && typeof t.active === "number" && Array.isArray(t.done)));
  } catch {
    return {};
  }
}
