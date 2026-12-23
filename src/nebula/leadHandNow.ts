// What a serve's own copy of the lead rules (src/headless/leads.ts) knows
// besides its threads: what the apps last told its machine. In an app there's
// none of it, and everything here says so. Kept apart so the rules can ask
// without knowing which they run in.
export interface HandNow {
  /** This machine, as its serve calls it. */
  name: string;
  /** Read what the apps said again: asked before each thing done for a lead,
   *  so a lower level or your own words count at once. Throws when it can't. */
  refresh: () => Promise<void>;
  /** Whether it's switched on: off, it finishes what it began and starts nothing. */
  on: () => boolean;
  /** Words of yours for a lead wait in an app. */
  words: (leadId: string) => boolean;
  /** The projects it acts in. Nothing is asked of git or GitHub about others. */
  projects: () => ReadonlySet<string>;
  /** What the apps hold a thread for: "pinned", "flagged", "queued", "draft", "open". */
  holds: (agentId: string) => ReadonlySet<string>;
}

let hand: HandNow | null = null;
export const setHand = (h: HandNow) => void (hand = h);
export const handNow = (): HandNow | null => hand;

/** Whether this copy looks after what's in a project: an app does everywhere. */
export const looksAfter = (projectId: string | undefined): boolean => !hand || (!!projectId && hand.projects().has(projectId));
