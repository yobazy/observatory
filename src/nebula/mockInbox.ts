// The browser preview's older threads, so the Inbox has days to group and
// turns to mark: finished over the last week and more, most flagged by the
// app when their turn ended unseen, one flagged by you. Never loaded in the app.
import { getState, setState } from "./store";
import type { Agent, AgentStatus } from "./types";
import type { Step, Turn } from "./turnsummary";

const min = 60_000;
const hour = 60;
const day = 24 * hour;

type Make = (id: string, worktree: string, name: string, status: AgentStatus, ago: number, prompts: string[], extra?: Partial<Agent>) => Agent;

/** id, checkout, name, minutes ago, prompt, unseen. */
const OLDER: [string, string, string, number, string, boolean][] = [
  ["i1", "w2", "Stripe Event Log", 5 * hour, "log every stripe event we skip as a duplicate", false],
  ["i2", "wm0", "Pricing Copy Pass", 27 * hour, "tighten the copy on the pricing page", true],
  ["i3", "wm4", "Button Tokens", 30 * hour, "move the button colors onto design tokens", false],
  ["i4", "wm1", "Orders CSV Export", 3 * day, "export the filtered orders as CSV", false],
  ["i5", "wm3", "Retry Webhook Docs", 9 * day, "document how invoice webhooks retry", false],
];

/** And one that stopped with an error in storefront, so the project open at
 *  launch shows every state word its rows can say (S122). */
const FAILED: Parameters<Make> = ["i6", "w2", "Refund Retries", "terminated", 30, ["retry failed refunds with the same idempotency key"]];

export const INBOX_AGENTS = (agent: Make): Agent[] => [
  ...OLDER.map(([id, wt, name, ago, prompt, unseen]) => agent(id, wt, name, "finished", ago, [prompt], { unseen })),
  agent(...FAILED),
];

/** Their latest turns, for the Inbox's marks. */
export function inboxTurn(id: string, root: string, step: (tool: string, target: string, ok?: boolean | null) => Step): Omit<Turn, "number" | "dropped" | "interrupted"> | null {
  const now = Math.floor(Date.now() / 1000);
  const row = OLDER.find((o) => o[0] === id);
  if (!row) return null;
  const last = now - row[3] * 60;
  const steps: Record<string, Step[]> = {
    i1: [step("Edit", `${root}/src/webhooks/seen.ts`), step("Bash", "npm test", true), step("Bash", "git commit -am 'Log skipped events'"), step("Bash", "gh pr create --fill"), step("Bash", "gh pr merge --squash")],
    i2: [step("Edit", `${root}/src/pages/pricing.astro`), step("Edit", `${root}/src/pages/index.astro`), step("Bash", "git commit -am 'Tighter pricing copy'"), step("Bash", "git push")],
    i3: [
      ...Array.from({ length: 19 }, (_, i) => step("Bash", `rg -n 'button-${i}' src`)),
      step("Bash", "node scripts/tokens.mjs --check", false),
      ...["Button.tsx", "tokens.css", "theme.ts"].map((f) => step("Edit", `${root}/src/${f}`)),
      step("Bash", "npm test", true),
      step("Bash", "git commit -am 'Buttons use tokens'"),
      step("Bash", "git push"),
    ],
    i4: [step("Edit", `${root}/src/orders/export.ts`), step("Bash", "npm test", false), step("Bash", "npm test", false)],
    i5: [step("Write", `${root}/docs/webhooks.md`), step("Bash", "git commit -am 'Webhook retry docs'"), step("Bash", "gh pr create --fill")],
  };
  return { prompt: row[4], started: last - 20 * 60, last, steps: steps[id] ?? [], said: "Done." };
}

/** Flag them to follow up: the app's own flags, and yours on the CSV export. */
export function seedInboxFlags() {
  const at = (id: string) => getState().agents[id]?.status_changed_at ?? Date.now() - OLDER.find((o) => o[0] === id)![3] * min;
  const flags = () => ({
    followUps: Object.fromEntries(OLDER.map(([id]) => [id, at(id)])),
    autoFollowUps: Object.fromEntries(OLDER.filter(([id]) => id !== "i4").map(([id]) => [id, true as const])),
  });
  try {
    const saved = JSON.parse(localStorage.getItem("observatory.prefs") ?? "{}");
    if (!("followUps" in saved)) localStorage.setItem("observatory.prefs", JSON.stringify({ ...saved, ...flags() }));
  } catch {
    // The preview without storage has no flags.
  }
  // The prefs may have loaded already, or may load after this.
  const apply = () => {
    if (!getState().prefs.followUps) setState((st) => ({ prefs: { ...st.prefs, ...flags() } }));
  };
  apply();
  setTimeout(apply, 500);
}
