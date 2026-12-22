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
  /** Words of yours for a lead wait in an app. */
  words: (leadId: string) => boolean;
  /** What the apps hold a thread for: "pinned", "flagged", "queued", "draft", "open". */
  holds: (agentId: string) => ReadonlySet<string>;
}

let hand: HandNow | null = null;
export const setHand = (h: HandNow) => void (hand = h);
export const handNow = (): HandNow | null => hand;
