// Decisions put away on the phone (S83), as the desktop keeps its own
// (decisions.ts's putAway, "agent:entry"): each by `hostId/agentId:entry`
// (waiting.ts's decisionKey with the phone's thread key), so it stays away
// after a reload until its thread asks something new. Kept in the phone's
// storage, handed in, so its tests run under Node.
import { readPutAway, withPutAway } from "@shared/nebula/waiting";

export interface KeyValue {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export const PUT_AWAY_KEY = "observatory.decisions.putAway";

export class PutAway {
  private keys = new Set<string>();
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
    this.loading ??= this.store.getItem(PUT_AWAY_KEY).then(
      (raw) => this.set(withPutAway(readPutAway(raw), [...this.keys])),
      () => {},
    );
    return this.loading;
  }

  /** Put these away and store them, after the stored list is read so it
   *  isn't written over. */
  async add(keys: readonly string[]): Promise<void> {
    this.set(withPutAway(this.keys, keys));
    await this.load();
    await this.store.setItem(PUT_AWAY_KEY, JSON.stringify([...this.keys])).catch(() => {
      // Storage full or gone: away for this run only.
    });
  }

  /** Undo: these come back, and the stored list says so. */
  async remove(keys: readonly string[]): Promise<void> {
    await this.load();
    const drop = new Set(keys);
    this.set([...this.keys].filter((k) => !drop.has(k)));
    await this.store.setItem(PUT_AWAY_KEY, JSON.stringify([...this.keys])).catch(() => {});
  }

  subscribe(f: () => void): () => void {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }

  private set(keys: string[]) {
    this.keys = new Set(keys);
    this.subs.forEach((f) => f());
  }
}
