// The browser preview's team (team.ts): Product URL Slugs has brought in
// three others, one at work with a question answered, one done, one that
// stopped before it was done. Seen once Settings › Agents has it on.
import type { Team } from "./team";

const ME = "a5";
const MIN = 60_000;

export function mockTeam(agent: string): Team {
  const all = [ME, "a1", "a3", "a4"];
  if (!all.includes(agent)) return { members: [], links: [], messages: [] };
  const now = Date.now();
  const link = (worker: string, ago: number, doneAt: number | null, stoppedAt: number | null) => ({ worker, starter: ME, depth: 1, at: now - ago * MIN, doneAt, stoppedAt });
  const msg = (id: number, from: string, to: string, kind: Team["messages"][number]["kind"], body: string, ago: number, replyTo: number | null = null) => ({
    id,
    from,
    to,
    kind,
    body,
    replyTo,
    at: now - ago * MIN,
    readAt: now - ago * MIN,
  });
  return {
    members: all.filter((id) => id !== agent),
    links: [link("a1", 14, null, null), link("a3", 12, now - 6 * MIN, null), link("a4", 9, null, now - 2 * MIN)],
    messages: [
      msg(1, ME, "a1", "task", "Check that search still finds products by their old slugs after the unicode change.", 14),
      msg(2, ME, "a3", "task", "Review the slug migration for carts that hold a renamed product.", 12),
      msg(3, ME, "a4", "task", "Make sure invoice lines keep the slug they were billed with.", 9),
      msg(4, "a1", ME, "question", "Should an old slug redirect to the new one, or keep serving the page?", 8),
      msg(5, ME, "a1", "reply", "Redirect with a 301, and keep the old slug in slug_history.", 7, 4),
      msg(6, "a3", ME, "done", "Carts are fine: they hold product ids, not slugs. One test added in cart/sync.test.ts.", 6),
      msg(7, "a4", ME, "notice", "It stopped without saying it was done. See where it got to: nebula read a4 --lines 60", 2),
    ],
  };
}
