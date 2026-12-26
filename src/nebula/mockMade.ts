// The browser preview's Made index (madeStore.ts): every demo thread's replies
// read for files once the demo threads are in, as the Read view would read
// them, and a few replies that name mockups. Nothing here runs in the app.
import { getState, subscribe } from "./store";
import { mockTranscript } from "./mock";
import { storyOn } from "./mockStory";
import type { MadeEntry } from "./madeIndex";
import type { Agent } from "./types";

/** Replies the demo threads' own logs don't have, by agent id: what a
 *  design thread and the cart thread made. */
const MORE: Record<string, string> = {
  a6:
    "The hero mockups are in `mockups/hero-mock.html` and `mockups/hero-mock-phone.png`, with the pricing grid first. The grid's three layouts side by side: `docs/pricing-grid-mock.pdf`.",
  a2: "I sketched the checkout first: the mockup is at `mockups/checkout.html`, and the plan is in `docs/checkout-plan.md`.",
  a8: "The command menu, open on an order: `docs/shots/orders-menu.png`. Notes for the copy are in `docs/command-menu.md`.",
  a7: "The Lighthouse report before and after: `reports/lighthouse-before.html`, `reports/lighthouse-after.html`. The page as it loads, before and after: `reports/home-before.png`, `reports/home-after.png`.",
};

export function seedMade(note: (agent: Agent, entries: MadeEntry[]) => void) {
  const seed = () => {
    const s = getState();
    if (!s.loaded || !Object.keys(s.agents).length) return false;
    for (const a of Object.values(s.agents)) {
      const entries: MadeEntry[] = [...(mockTranscript(s, a.id)?.entries ?? [])];
      // The story's threads share a few ids with these, and made none of it.
      const more = storyOn() ? undefined : MORE[a.id];
      // Said a minute before the thread last changed.
      if (more) entries.push({ kind: "claude", text: more, at: Math.floor(a.status_changed_at / 1000) - 60 });
      if (entries.length) note(a, entries);
    }
    return true;
  };
  if (seed()) return;
  const off = subscribe(() => seed() && off());
}
