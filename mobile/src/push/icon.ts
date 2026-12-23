// The number on the app's icon: what the Decisions tab's badge says, set as
// it changes while the app is in front. Away, each machine's serve sets it
// with what it pushes (serve/icon/), and it knows only its own threads: so
// each is told, as it changes, what the icon shows and when each of the
// other machines' decisions leaves Waiting now. Free of React Native, so its
// tests run under Node.
import { leavesAt, type Decision } from "@shared/nebula/waiting";

export interface IconDeps {
  /** Waiting now on every machine; null while that isn't known. */
  waiting(): readonly Decision[] | null;
  /** The machines that push to this phone. */
  hosts(): readonly string[];
  /** Put `n` on the icon. */
  show(n: number): Promise<unknown>;
  now?(): number;
  /** Tell a machine; rejects when it couldn't be. */
  tell(hostId: string, says: IconSays): Promise<unknown>;
}

export interface IconSays {
  shown: number;
  /** When each other machine's decision leaves Waiting now by itself (ms);
   *  0 for a prompt, which doesn't. */
  elsewhere: number[];
}

export const saysTo = (hostId: string, waiting: readonly Decision[]): IconSays => ({
  shown: waiting.length,
  elsewhere: waiting.filter((d) => d.hostId !== hostId).map(leavesAt),
});

/** A machine that couldn't be told, or is too old to be, is told again this
 *  much later, or as soon as there's something else to say. */
export const AGAIN_MS = 30_000;

export class IconNumber {
  private front = true;
  private shown = -1;
  /** What each machine was told, and when to say it again if that failed. */
  private told = new Map<string, { text: string; again: number }>();
  private readonly deps: IconDeps;

  constructor(deps: IconDeps) {
    this.deps = deps;
  }

  /** Something moved: the icon and the machines hear it if the number did. */
  look() {
    // Away, the machines have it: what's known here is from before.
    if (!this.front) return;
    const waiting = this.deps.waiting();
    if (!waiting) return;
    if (waiting.length !== this.shown) {
      this.shown = waiting.length;
      void this.deps.show(waiting.length).catch(() => {});
    }
    for (const id of this.deps.hosts()) {
      const says = saysTo(id, waiting);
      const text = JSON.stringify(says);
      const now = (this.deps.now ?? Date.now)();
      const was = this.told.get(id);
      if (was?.text === text && now < was.again) continue;
      const telling = { text, again: Infinity };
      this.told.set(id, telling);
      this.deps.tell(id, says).catch(() => void (telling.again = now + AGAIN_MS));
    }
  }

  /** The app came in front (true) or went to the background. */
  setFront(front: boolean) {
    if (front && !this.front) {
      // A machine may have changed the number, or been told of another, since.
      this.shown = -1;
      this.told.clear();
    }
    this.front = front;
    this.look();
  }
}
