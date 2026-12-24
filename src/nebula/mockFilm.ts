// The threads the film's scenes are about (scripts/demo/scenes.mjs), over the
// story's own (mockStory.ts): `localStorage["mock.film"]` names the scene.
// "pictures" shows two layouts to choose from and redraws the one you comment
// on; "review" has a pull request with comments and a failed check, which it
// works through once you send them; "limit" has a thread out of usage, to
// carry on in another agent. Nothing here runs in the app.
import type { Agent, AgentStatus, Worktree } from "./types";
import type { Entry, TStep, Transcript } from "./transcript";

type Tree = (id: string, project_id: string, path: string, branch: string, sort_order: number) => Worktree;
type Thread = (id: string, worktree_id: string, name: string, status: AgentStatus, ago: number, prompt: string, extra?: Partial<Agent>) => Agent;

export interface Film {
  trees: Worktree[];
  threads: Agent[];
  /** The thread that's open when it starts. */
  open: string;
  /** The threads of the story it stands in for. */
  instead: string[];
  /** How long its turn takes once you've sent something, ms. */
  turn: number;
  /** When its pull request is worth reading again, ms after that. */
  looks: number[];
}

const CODE = "/Users/dev/code";
const step = (tool: string, target: string, ok: boolean | null = true, detail?: string): TStep => ({ tool, target, ok, ...(detail ? { detail } : {}) });

/** What you sent the scene's thread, and when. */
let sent: { text: string; at: number } | null = null;
const since = () => (sent ? Date.now() - sent.at : -1);
export function filmSent(text: string) {
  sent ??= { text, at: Date.now() };
}

const name = (): string | null => (typeof localStorage === "undefined" ? null : localStorage.getItem("mock.film"));

export function film(tree: Tree, thread: Thread): Film | null {
  switch (name()) {
    case "pictures":
      return {
        trees: [tree("wcheckout", "p0", "storefront-worktrees/checkout-layout", "checkout-layout", 1)],
        threads: [thread("checkout", "wcheckout", "Checkout Layout", "finished", 1, "try two layouts for the checkout page and show me both")],
        open: "checkout",
        instead: ["story", "wstory"],
        turn: 2_600,
        looks: [],
      };
    case "review":
      return {
        trees: [tree("wretries", "p0", "storefront-worktrees/cart-retries", "cart-retries", 1)],
        threads: [thread("retries", "wretries", "Cart Sync Retries", "finished", 9, "cart sync drops items when the API times out. make it retry, and open a PR")],
        open: "retries",
        instead: ["story", "wstory"],
        turn: 3_300,
        looks: [2_300, 3_300, 3_900],
      };
    case "limit":
      return {
        trees: [],
        threads: [thread("synonyms", "s0", "Search Synonyms", "finished", 3, "why does search ignore synonyms like tee and t-shirt?")],
        open: "synonyms",
        instead: ["a1"],
        turn: 0,
        looks: [],
      };
    default:
      return null;
  }
}

const LAYOUTS = `**Two checkout layouts are ready to compare.**

✅ Both built · 🟠 Not committed

**Needs you**
1. Which one should I finish?  A Summary beside the form \`${CODE}/storefront-worktrees/checkout-layout/shots/checkout-side.png\` · B One column \`${CODE}/storefront-worktrees/checkout-layout/shots/checkout-column.png\`

I'd pick **1A**.`;

const REDRAWN = `**The total is on the button now.**

✅ Tests pass

![The checkout, with the total on the button](${CODE}/storefront-worktrees/checkout-layout/shots/checkout-total.png)`;

const REVIEWED = `**Both comments and the failed check are fixed.**

✅ Tests pass · ✅ Pushed

Retries stop after five tries, and two updates in one tick go in order. The e2e test was failing for the same reason.`;

const CAP = `- while (!(await this.trySend(update))) await sleep(1000);
+ for (const wait of [1, 2, 4, 8, 16]) {
+   if (await this.trySend(update)) return;
+   await sleep(wait * 1000);
+ }`;

/** What a thread's log holds now; undefined for one the scene isn't about. */
export function filmRead(agent: Agent | undefined, now: number): Transcript | undefined {
  const scene = name();
  if (!agent || !scene) return undefined;
  const out: Entry[] = [];
  const add = (kind: Entry["kind"], text: string, ago: number, steps: TStep[] = []) =>
    out.push({ n: out.length, kind, text, at: Math.floor((now - ago) / 1000), steps });
  const ms = since();
  const asked = agent.recent_prompts[0]?.text ?? "";
  if (scene === "pictures" && agent.id === "checkout") {
    const root = `${CODE}/storefront-worktrees/checkout-layout`;
    add("you", asked, 300_000);
    add("steps", "", 290_000, [step("Read", `${root}/src/checkout/Checkout.tsx`), step("Write", `${root}/src/checkout/Side.tsx`), step("Write", `${root}/src/checkout/Column.tsx`)]);
    add("claude", LAYOUTS, 60_000);
    if (!sent) return { entries: out, dropped: 0 };
    add("you", sent.text, ms);
    if (ms > 500) add("steps", "", ms - 500, [step("Edit", `${root}/src/checkout/Side.tsx`, ms > 1_500 || null), ...(ms > 1_500 ? [step("Bash", "npm test -- checkout", ms > 2_500 || null)] : [])]);
    if (ms > 2_500) add("claude", REDRAWN, ms - 2_500);
    return { entries: out, dropped: 0 };
  }
  if (scene === "review" && agent.id === "retries") {
    const root = `${CODE}/storefront-worktrees/cart-retries`;
    add("you", asked, 1_500_000);
    add("steps", "", 1_490_000, [step("Read", `${root}/src/cart/sync.ts`), step("Edit", `${root}/src/cart/sync.ts`), step("Bash", "git push -u origin cart-retries && gh pr create --fill")]);
    add("claude", "**Failed cart syncs retry now, and #131 is open.**\n\n✅ Pushed · ⚪ Waiting for review", 540_000);
    if (!sent) return { entries: out, dropped: 0 };
    add("you", sent.text, ms);
    if (ms > 400) {
      add("steps", "", ms - 400, [
        step("Edit", `${root}/src/cart/sync.ts`, ms > 1_100 || null, CAP),
        ...(ms > 1_100 ? [step("Bash", "npx playwright test cart", ms > 1_900 || null)] : []),
        ...(ms > 1_900 ? [step("Bash", "git push", ms > 2_300 || null)] : []),
      ]);
    }
    if (ms > 3_200) add("claude", REVIEWED, ms - 3_200);
    return { entries: out, dropped: 0 };
  }
  if (scene === "limit") {
    const root = `${CODE}/storefront`;
    if (agent.id === "synonyms") {
      add("you", asked, 900_000);
      add("claude", 'I\'ll check how the index is built, then what a search for "tee" matches.', 890_000);
      add("steps", "", 880_000, [step("Grep", "synonym"), step("Read", `${root}/src/search/analyzer.ts`), step("Read", `${root}/src/search/index.ts`)]);
      add("claude", "The synonym filter is dropped whenever the index is rebuilt. I'll put it back, then add a test that rebuilds first.", 200_000);
      const text = "You've hit your session limit · resets 3pm";
      add("claude", text, 180_000);
      return { entries: out, dropped: 0, turnEndedAt: now - 180_000, limit: { text, at: now - 180_000 } };
    }
    // The one that carries it on.
    if (agent.id.startsWith("af")) {
      const age = now - agent.status_changed_at;
      add("you", asked, age);
      if (age > 700) add("claude", "Picking this up from the synonym filter: it goes missing when the index is rebuilt.", age - 700);
      if (age > 1_300) add("steps", "", age - 1_300, [step("Read", `${root}/src/search/analyzer.ts`, age > 1_900 || null), ...(age > 1_900 ? [step("Edit", `${root}/src/search/analyzer.ts`, null)] : [])]);
      return { entries: out, dropped: 0 };
    }
  }
  return undefined;
}

const comment = (id: string, path: string, line: number, author: string, body: string, diffHunk: string) => ({
  id,
  isResolved: false,
  isOutdated: false,
  path,
  line,
  originalLine: line,
  hunk: { nodes: [{ diffHunk }] },
  comments: {
    nodes: [{ author: { __typename: "User", login: author }, body, url: `https://github.com/acme/storefront/pull/131#discussion_${id}`, createdAt: new Date(Date.now() - 240_000).toISOString() }],
  },
});

const comments = () =>
  since() > 2_200
    ? []
    : [
        comment("f1", "src/cart/sync.ts", 42, "maya", "This never gives up. Can it stop after a few tries and tell the shopper?", "@@ -40,2 +40,3 @@\n   async flush(update) {\n+    while (!(await this.trySend(update))) await sleep(1000);"),
        comment("f2", "src/cart/sync.test.ts", 77, "devon", "Can we cover two updates landing in the same tick?", '@@ -75,2 +75,3 @@\n   it("retries", async () => {\n+    await sync.push(a);'),
      ];

/** What a thread started in the film calls itself, by what it was asked. */
export const filmName = (prompt: string): string | null =>
  ([["cart badge", "Cart Badge Count"], ["pricing link", "Pricing Link"], ["dark mode", "Dashboard Dark Mode"], ["Search Synonyms", "Synonym Filter Fix"]] as const).find(([said]) => prompt.includes(said))?.[1] ?? null;

/** The commit the scene's branch is at. */
export const filmHead = (worktreeId: string): string | null => (name() !== "review" || worktreeId !== "wretries" ? null : since() < 2_200 ? "c4d81f2" : "e07b3aa");

/** The open comments on the scene's pull request, for the PR panel. */
export const filmPanel = () => (name() === "review" ? { pullRequest: { reviewThreads: { nodes: comments() } } } : null);

/** The scene's pull request, as gh would describe it. */
export function filmPr(worktreeId: string) {
  if (name() !== "review" || worktreeId !== "wretries") return null;
  const ms = since();
  const url = "https://github.com/acme/storefront/actions/runs/900/job/901";
  const e2e = ms < 2_200 ? { status: "COMPLETED", conclusion: "FAILURE" } : ms < 3_800 ? { status: "IN_PROGRESS" } : { status: "COMPLETED", conclusion: "SUCCESS" };
  const open = comments();
  return {
    kind: "found" as const,
    pr: {
      url: "https://github.com/acme/storefront/pull/131",
      number: 131,
      title: "Retry failed cart syncs, then tell the shopper",
      state: "OPEN",
      isDraft: false,
      mergeable: "MERGEABLE",
      reviewDecision: ms < 3_800 ? "CHANGES_REQUESTED" : "APPROVED",
      additions: 38,
      deletions: 4,
      headRefOid: filmHead(worktreeId),
      statusCheckRollup: [{ name: "build", status: "COMPLETED", conclusion: "SUCCESS" }, { name: "e2e", detailsUrl: url, ...e2e }],
      review: { autoMergeAllowed: true, pullRequest: { id: "PR_film131", isInMergeQueue: false, isMergeQueueEnabled: false, reviewThreads: { totalCount: open.length, nodes: open } } },
    },
  };
}
