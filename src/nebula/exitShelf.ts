// Where useExit.ts keeps the copies of things on their way out: one per
// key, so a second close of the same thing (or another page) takes the
// first copy away instead of piling copies up. Pure, for its tests.

export interface Removable {
  remove(): void;
}

export class Shelf<T extends Removable> {
  private copies = new Map<string, T>();
  /** `copy` is leaving as `key`: any copy already leaving as it goes now. */
  put(key: string, copy: T): void {
    const old = this.copies.get(key);
    if (old && old !== copy) old.remove();
    this.copies.set(key, copy);
  }
  /** The copy leaving as `key`, taken off the shelf (something came back). */
  take(key: string): T | undefined {
    const copy = this.copies.get(key);
    this.copies.delete(key);
    return copy;
  }
  /** `copy` has finished leaving. */
  done(key: string, copy: T): void {
    copy.remove();
    if (this.copies.get(key) === copy) this.copies.delete(key);
  }
  get size(): number {
    return this.copies.size;
  }
}

/** Whether a page over the threads leaves a copy as it goes: only back to
 *  the threads. Another page replacing it is opaque from its first frame,
 *  so a copy under it would never show. */
export const pageLeavesCopy = (viewNow: string): boolean => viewNow === "sessions";
