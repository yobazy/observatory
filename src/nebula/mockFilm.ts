// The threads the film's scenes are about (scripts/demo/scenes.mjs), over the
// story's own (mockStory.ts): `localStorage["mock.film"]` names the scene.
// "pictures" shows two layouts to choose from and redraws the one you comment
// on; "review" has a pull request with comments and a failed check, which it
// works through once you send them; "limit" has a thread out of usage, to
// carry on in another agent. Nothing here runs in the app.
import type { Agent, AgentStatus, Worktree } from "./types";
import type { ThreadHealth } from "./sessionHealth";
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

/** The film's one task: Claude starts it, Codex carries it on, and you merge it. */
const BADGE_TASK = "storefront: badge when nearly sold out";
const stockTree = (tree: Tree) => tree("wstock", "p0", "storefront-worktrees/stock-badge", "stock-badge", 1);
/** The task you answer from the phone. */
const MENU = "admin-dashboard: faster orders menu";
const menuTree = (tree: Tree) => tree("wmenu", "p2", "admin-dashboard-worktrees/orders-menu", "orders-menu", 1);

export function film(tree: Tree, thread: Thread): Film | null {
  switch (name()) {
    case "decisions":
      return {
        trees: [stockTree(tree)],
        threads: [thread("stock", "wstock", "Low Stock Badge", "running", 9, BADGE_TASK)],
        open: "a1",
        instead: ["menu"],
        turn: 0,
        looks: [],
      };
    case "pictures":
      return {
        trees: [tree("wcheckout", "p0", "storefront-worktrees/checkout-layout", "checkout-layout", 1)],
        threads: [thread("checkout", "wcheckout", "Checkout Layout", "finished", 1, "storefront: order summary beside checkout")],
        open: "checkout",
        instead: ["story", "wstory"],
        turn: 2_600,
        looks: [],
      };
    case "review":
      return {
        trees: [stockTree(tree)],
        threads: [thread("stock", "wstock", "Low Stock Badge", "finished", 9, BADGE_TASK, { kind: "codex", model: "gpt-5.5" })],
        open: "stock",
        instead: ["story", "wstory"],
        turn: 3_300,
        looks: [2_300, 3_300, 3_900],
      };
    case "limit":
      return {
        trees: [stockTree(tree)],
        threads: [thread("badge", "wstock", "Low Stock Badge", "finished", 3, BADGE_TASK)],
        open: "badge",
        instead: ["menu"],
        turn: 0,
        looks: [],
      };
    case "phone":
      return {
        trees: [menuTree(tree)],
        threads: [thread("menu", "wmenu", "Orders Menu Speed", "running", 8, MENU, { kind: "codex", model: "gpt-5.5" })],
        open: "a1",
        instead: ["menu"],
        turn: 0,
        looks: [],
      };
    default:
      return null;
  }
}

const SHOTS = `${CODE}/storefront-worktrees/checkout-layout/shots`;
const LAYOUTS = `**The order summary sits beside the form now.**

✅ Tests pass

![Before](${SHOTS}/checkout-before.png)
![After](${SHOTS}/checkout-after.png)`;

const REDRAWN = `**The total is on the button now.**

✅ Tests pass

![The checkout, with the total on the button](${SHOTS}/checkout-total.png)`;

const REVIEWED = `**Both comments and the failed check are fixed.**

✅ Tests pass · ✅ Pushed

The badge hides once something sells out, and a product with no stock count has a test. The e2e test was failing on a sold-out mug.`;

const BADGE = `- if (left <= 7) return <Badge>Only {left} left</Badge>;
+ if (left > 0 && left <= 7) return <Badge>Only {left} left</Badge>;`;

const BADGE_TEST = `  it("shows the badge", () => {
+  it("shows nothing without a stock count", () => {
+    render(<StockBadge product={{ ...mug, stock: undefined }} />);
+    expect(screen.queryByText(/left/)).toBeNull();
+  });`;

const LIMIT = "You've hit your session limit · resets 3pm";

/** The film cuts the wait: what takes it seconds took the agent minutes. */
const CUT = 250_000;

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
    add("you", sent.text, ms + (ms > 2_500 ? CUT : 0));
    if (ms > 500) add("steps", "", ms - 500, [step("Edit", `${root}/src/checkout/Side.tsx`, ms > 1_500 || null), ...(ms > 1_500 ? [step("Bash", "npm test -- checkout", ms > 2_500 || null)] : [])]);
    if (ms > 2_500) add("claude", REDRAWN, ms - 2_500);
    return { entries: out, dropped: 0 };
  }
  if (scene === "review" && agent.id === "stock") {
    const root = `${CODE}/storefront-worktrees/stock-badge`;
    add("you", asked, 1_500_000);
    add("steps", "", 1_490_000, [step("Read", `${root}/src/product/Product.tsx`), step("Write", `${root}/src/product/StockBadge.tsx`), step("Bash", "git push -u origin stock-badge && gh pr create --fill")]);
    add("claude", "**Product pages say when 7 or fewer are left, and #134 is open.**\n\n✅ Pushed · ⚪ Waiting for review", 540_000);
    if (!sent) return { entries: out, dropped: 0 };
    add("you", sent.text, ms + (ms > 3_200 ? CUT : 0));
    if (ms > 400) {
      add("steps", "", ms - 400, [
        step("Edit", `${root}/src/product/StockBadge.tsx`, ms > 1_100 || null, BADGE),
        step("Edit", `${root}/src/product/StockBadge.test.tsx`, ms > 1_100 || null, BADGE_TEST),
        ...(ms > 1_100 ? [step("Bash", "npx playwright test product", ms > 1_900 || null)] : []),
        ...(ms > 1_900 ? [step("Bash", "git push", ms > 2_300 || null)] : []),
      ]);
    }
    if (ms > 3_200) add("claude", REVIEWED, ms - 3_200);
    return { entries: out, dropped: 0 };
  }
  if (scene === "limit") {
    const root = `${CODE}/storefront-worktrees/stock-badge`;
    if (agent.id === "badge") {
      add("you", asked, 900_000);
      add("claude", "I'll start with where stock counts come from.", 890_000);
      add("steps", "", 880_000, [step("Read", `${root}/src/product/Product.tsx`), step("Read", `${root}/src/product/stock.ts`)]);
      add("claude", QUESTION, 700_000);
      add("you", "1 A", 690_000);
      add("steps", "", 680_000, [step("Edit", `${root}/src/product/stock.ts`)]);
      add("claude", LIMIT, 180_000);
      return { entries: out, dropped: 0, turnEndedAt: now - 180_000, limit: { text: LIMIT, at: now - 180_000 } };
    }
    // The one that carries it on.
    if (agent.id.startsWith("af")) {
      const age = now - agent.status_changed_at;
      add("you", asked, age);
      if (age > 700) add("claude", "I'll show the stock count at 7 or fewer.", age - 700);
      if (age > 1_300) add("steps", "", age - 1_300, [step("Read", `${root}/src/product/stock.ts`, age > 1_900 || null), ...(age > 1_900 ? [step("Write", `${root}/src/product/StockBadge.tsx`, null)] : [])]);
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
    nodes: [{ author: { __typename: "User", login: author }, body, url: `https://github.com/acme/storefront/pull/134#discussion_${id}`, createdAt: new Date(Date.now() - 240_000).toISOString() }],
  },
});

const comments = () =>
  since() > 2_200
    ? []
    : [
        comment("f1", "src/product/StockBadge.tsx", 12, "maya", 'This says "Only 0 left" once it\'s sold out. Can it hide then?', "@@ -11,1 +11,2 @@\n   const left = product.stock;\n+  if (left <= 7) return <Badge>Only {left} left</Badge>;"),
        comment("f2", "src/product/StockBadge.test.tsx", 20, "devon", "Can we cover a product with no stock count?", '@@ -18,1 +18,2 @@\n   it("shows the badge", () => {\n+    render(<StockBadge product={mug} />);'),
      ];

/** What its machine says of a thread at its usage limit, for its label. */
export const filmHealth = (now: number): ThreadHealth | null =>
  name() === "limit" ? { agent: "badge", context: null, compactions: [], continue: null, limit: { text: LIMIT, at: now - 180_000, full: true, until: null, menu: false, odd: null }, noCompact: false, noContinue: false } : null;

/** What a thread started in the film calls itself, by what it was asked. */
export const filmName = (prompt: string): string | null =>
  ([["order summary", "Checkout Layout"], ["nearly sold out", "Low Stock Badge"], ["orders menu", "Orders Menu Speed"], ["alert when", "Shipping Alerts"], ["Low Stock Badge", "Low Stock Badge"]] as const).find(([said]) => prompt.includes(said))?.[1] ?? null;

/** And the first thing it says. */
export const filmFirst = (prompt: string): string | null =>
  ([["order summary", "I'll split the checkout into two columns."], ["nearly sold out", "I'll start with where stock counts come from."], ["orders menu", "I'll time how long the menu takes to open."], ["alert when", "I'll see how the app hears about orders."]] as const).find(([said]) => prompt.includes(said))?.[1] ?? null;

/** The commit the scene's branch is at. */
export const filmHead = (worktreeId: string): string | null => (name() !== "review" || worktreeId !== "wstock" ? null : since() < 2_200 ? "c4d81f2" : "e07b3aa");

/** The open comments on the scene's pull request, for the PR panel. */
export const filmPanel = () => (name() === "review" ? { pullRequest: { reviewThreads: { nodes: comments() } } } : null);

/** What the film's one task asks you. */
const QUESTION = `**The badge is ready to go on product pages.**

✅ Tests pass

**Needs you**
1. When should the badge appear?  A 7 or fewer: about a day's sales · B 3 or fewer: only the last few

I'd pick **1A**.`;

/** What a scene's own thread asks. */
export const filmAsks = (id: string) =>
  name() === "decisions" && id === "stock"
    ? QUESTION
    : name() === "phone" && id === "menu"
    ? `**The orders menu opens in 40 ms now.**

✅ Tests pass · ✅ Pushed

**Needs you**
1. What should it open on?  A The newest: it opens on the newest orders · B Late ones: orders past their date come first

I'd pick **1A**.`
    : null;

/** The scene's pull request, as gh would describe it. */
export function filmPr(worktreeId: string) {
  if (name() !== "review" || worktreeId !== "wstock") return null;
  const ms = since();
  const url = "https://github.com/acme/storefront/actions/runs/900/job/901";
  const e2e = ms < 2_200 ? { status: "COMPLETED", conclusion: "FAILURE" } : ms < 3_800 ? { status: "IN_PROGRESS" } : { status: "COMPLETED", conclusion: "SUCCESS" };
  const open = comments();
  return {
    kind: "found" as const,
    pr: {
      url: "https://github.com/acme/storefront/pull/134",
      number: 134,
      title: "Show when items are nearly sold out",
      state: "OPEN",
      isDraft: false,
      mergeable: "MERGEABLE",
      reviewDecision: ms < 3_800 ? "CHANGES_REQUESTED" : "APPROVED",
      additions: 38,
      deletions: 4,
      headRefOid: filmHead(worktreeId),
      statusCheckRollup: [{ name: "build", status: "COMPLETED", conclusion: "SUCCESS" }, { name: "e2e", detailsUrl: url, ...e2e }],
      review: { autoMergeAllowed: true, pullRequest: { id: "PR_film134", isInMergeQueue: false, isMergeQueueEnabled: false, reviewThreads: { totalCount: open.length, nodes: open } } },
    },
  };
}
