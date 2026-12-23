// Decisions put away on the phone (S83), as the desktop keeps its own
// (decisions.ts's putAway, "agent:entry"): each by `hostId/agentId:entry`
// (waiting.ts's decisionKey with the phone's thread key), so it stays away
// after a reload until its thread asks something new. Each machine keeps the
// ones on its own threads too (decisions_away.rs), put away here or on the
// Mac, for the number on the app's icon: what it hasn't been told yet waits
// here (`unsent`), and its list takes the place of what the phone had. Kept
// in the phone's storage, handed in, so its tests run under Node.
import { readPutAway, withPutAway } from "@shared/nebula/waiting";

export interface KeyValue {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export const PUT_AWAY_KEY = "observatory.decisions.putAway";
/** Every machine's newest few hundred (decisions_away.rs), together. */
const MOST = 1500;
/** What its machine hasn't been told: each key, and whether it's away. */
export const UNSENT_KEY = "observatory.decisions.putAway.unsent";

/** `raw` read back; null when there's none, from before machines were told. */
function readUnsent(raw: string | null): Map<string, boolean> | null {
  try {
    const v: unknown = JSON.parse(raw ?? "null");
    return Array.isArray(v) ? new Map(v.filter((x): x is [string, boolean] => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "boolean")) : null;
  } catch {
    return null;
  }
}

export class PutAway {
  private keys = new Set<string>();
  private pending = new Map<string, boolean>();
  private loading: Promise<void> | null = null;
  private readonly subs = new Set<() => void>();
  private readonly store: KeyValue;

  constructor(store: KeyValue) {
    this.store = store;
  }

  /** What's put away: empty until load() has read the stored list. */
  get current(): ReadonlySet<string> {
    return this.keys;
  }

  /** Read the stored list once. Anything put away before it's read is kept
   *  beside it, not lost. */
  load(): Promise<void> {
    this.loading ??= Promise.all([this.store.getItem(PUT_AWAY_KEY), this.store.getItem(UNSENT_KEY)]).then(
      ([raw, left]) => {
        const had = readPutAway(raw);
        // From before the machines kept them: they're told of them all.
        const unsent = readUnsent(left) ?? new Map([...had].map((k) => [k, true]));
        this.pending = new Map([...unsent, ...this.pending]);
        this.set(withPutAway(had, [...this.keys], MOST));
      },
      () => {},
    );
    return this.loading;
  }

  /** Put these away and store them, after the stored list is read so it
   *  isn't written over. */
  add(keys: readonly string[]): Promise<void> {
    this.mark(keys, true);
    this.set(withPutAway(this.keys, keys, MOST));
    return this.save();
  }

  /** Undo: these come back, and the stored list says so. */
  async remove(keys: readonly string[]): Promise<void> {
    await this.load();
    this.mark(keys, false);
    const drop = new Set(keys);
    this.set([...this.keys].filter((k) => !drop.has(k)));
    await this.save();
  }

  /** What `hostId` hasn't been told, by its own threads' ids. */
  unsent(hostId: string): { away: string[]; back: string[] } {
    const mine = [...this.pending].filter(([k]) => k.startsWith(`${hostId}/`)).map(([k, away]) => ({ k: k.slice(hostId.length + 1), away }));
    return { away: mine.filter((x) => x.away).map((x) => x.k), back: mine.filter((x) => !x.away).map((x) => x.k) };
  }

  /** `hostId` took these; one changed again meanwhile still waits. */
  took(hostId: string, keys: readonly string[], away: boolean): Promise<void> {
    for (const k of keys) if (this.pending.get(`${hostId}/${k}`) === away) this.pending.delete(`${hostId}/${k}`);
    return this.save();
  }

  /** All that's put away on `hostId`'s threads, as it has it. */
  heard(hostId: string, list: readonly string[]): Promise<void> {
    const mine = list.map((k) => `${hostId}/${k}`).filter((k) => this.pending.get(k) !== false);
    const waits = [...this.pending].filter(([k, away]) => away && k.startsWith(`${hostId}/`)).map(([k]) => k);
    const next = withPutAway([...this.keys].filter((k) => !k.startsWith(`${hostId}/`)), [...mine, ...waits], MOST);
    if (next.length === this.keys.size && next.every((k) => this.keys.has(k))) return Promise.resolve();
    this.set(next);
    return this.save();
  }

  subscribe(f: () => void): () => void {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }

  private mark(keys: readonly string[], away: boolean) {
    for (const k of keys) this.pending.set(k, away);
  }

  private async save(): Promise<void> {
    await this.load();
    // For a machine too old to take them, no more than the list itself.
    this.pending = new Map([...this.pending].slice(-MOST));
    // Storage full or gone: for this run only.
    await Promise.all([
      this.store.setItem(PUT_AWAY_KEY, JSON.stringify([...this.keys])),
      this.store.setItem(UNSENT_KEY, JSON.stringify([...this.pending])),
    ]).catch(() => {});
  }

  private set(keys: string[]) {
    this.keys = new Set(keys);
    this.subs.forEach((f) => f());
  }
}
