// Which threads' limit cards are offering "Continue with…" right now, so the
// line under a thread's band leaves a limit's offer to its own card, and
// only its own: in a split, another thread's card says nothing about this
// one. A count per thread, as two Read views of one thread may both hold it.
// Kept free of the app so its tests run under plain Node.

export class CardOffers {
  private held = new Map<string, number>();
  private listeners = new Set<() => void>();
  /** Bumped on every change, for useSyncExternalStore. */
  version = 0;

  /** A card for `agent` shows the offer; call the result when it stops. */
  hold(agent: string): () => void {
    this.held.set(agent, (this.held.get(agent) ?? 0) + 1);
    this.changed();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const n = (this.held.get(agent) ?? 1) - 1;
      if (n > 0) this.held.set(agent, n);
      else this.held.delete(agent);
      this.changed();
    };
  }

  /** Whether a card is offering it for `agent`. */
  has(agent: string): boolean {
    return this.held.has(agent);
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  private changed() {
    this.version++;
    this.listeners.forEach((l) => l());
  }
}

export const cardOffers = new CardOffers();
