// Browser preview (`npm run dev` outside Tauri): demo projects and a canned
// terminal, so the UI can be styled without a daemon. Never loaded in the app.
import { byId, fromDaemon, getState, setState } from "./store";
import type { GitStatus } from "./git";
import type { UsageBucket, UsageReport } from "./usage";
import type { AutomationsReport, RawJob } from "./automations";
import type { Agent, AgentStatus, EntityId, Project, SessionRef, Worktree } from "./types";
import type { State } from "./store";
import type { ThreadEdit } from "./threadfiles";
import type { Step as TurnStep, Turn } from "./turnsummary";
import type { Entry as TranscriptEntry, Transcript } from "./transcript";
import { allCards, cardFor, draftCard, saveCard, saveLead } from "./cards";
import { homeSignature, reloadBatches, type Batch, type BatchTask } from "./batch";
import { leadActs, updateLeadActs } from "./leadActions";
import { byLead, byThread, byTop, byYou, lineageRecord, reloadLineage, saveLineage, withStart, type Origin } from "./lineage";
import type { TrafficEntry } from "./traffic";
import { longThread } from "./mockThread";
import { mockTyped, withArrival } from "./mockArrival";
import { withMockReview } from "./mockReview";

const now = Date.now();
const min = 60_000;

// A made-up team's work: a web shop and the projects around it.
const HOME = "/Users/dev/code";

const projects: Project[] = [
  "storefront",
  "marketing-site",
  "admin-dashboard",
  "mobile-app",
  "billing-api",
  "design-system",
  "data-pipeline",
].map((name, i) => ({
  id: `p${i}`,
  name,
  repo_path: `${HOME}/${name}`,
  sort_order: i,
}));

const worktrees: Worktree[] = [
  { id: "w0", project_id: "p0", path: `${HOME}/storefront`, branch: "main", is_main: true, sort_order: 0 },
  { id: "w1", project_id: "p0", path: `${HOME}/storefront-worktrees/cart-sync`, branch: "cart-sync", is_main: false, sort_order: 1 },
  { id: "w2", project_id: "p0", path: `${HOME}/storefront-worktrees/stripe-webhooks`, branch: "stripe-webhooks", is_main: false, sort_order: 2 },
  { id: "w3", project_id: "p0", path: `${HOME}/storefront-worktrees/search-facets`, branch: "search-facets", is_main: false, sort_order: 3 },
  ...projects.slice(1).map((p, i) => ({
    id: `wm${i}`,
    project_id: p.id,
    path: p.repo_path,
    branch: "main",
    is_main: true,
    sort_order: 0,
  })),
];

function agent(
  id: string,
  worktree_id: string,
  name: string,
  status: AgentStatus,
  ago: number,
  prompts: string[],
  extra: Partial<Agent> = {},
): Agent {
  return {
    id,
    worktree_id,
    name,
    status,
    archived: false,
    archived_at: 0,
    unseen: false,
    status_changed_at: now - ago * min,
    kind: "claude",
    custom_harness: null,
    model: "opus",
    effort: null,
    session_id: `s-${id}`,
    cloud_session_id: null,
    issue_url: null,
    role: "worker",
    sort_order: 0,
    alive: true,
    recent_prompts: prompts.map((text, i) => ({ text, submitted_at: now - (ago + i) * min })),
    ...extra,
  };
}

const agents: Agent[] = [
  agent("a1", "w0", "Search Synonyms", "running", 1, ["why does search ignore synonyms like tee and t-shirt?"]),
  agent("a2", "w1", "Sequential Cart Sync", "needs_feedback", 4, ["make cart sync apply one update at a time"]),
  agent("a3", "w1", "Sync Retry Backoff", "finished", 12, ["add exponential backoff when a cart sync fails"], { unseen: true }),
  agent("a4", "w2", "Invoice Webhooks", "running", 2, ["handle invoice.paid webhooks idempotently"], { kind: "codex", model: "gpt-5.5" }),
  agent("a5", "w0", "Product URL Slugs", "finished", 95, ["accept unicode product names in URL slugs"]),
  agent("a6", "wm0", "Hero Section Redesign", "needs_feedback", 9, ["rework the hero so the pricing grid leads"]),
  agent("a7", "wm0", "Lighthouse Fixes", "finished", 60 * 26, ["get lighthouse perf above 95"]),
  agent("a8", "wm1", "Orders Command Menu", "finished", 60 * 3, ["add a cmd+k menu for orders"], { unseen: true }),
  agent("a9", "wm2", "Share Sheet", "fresh", 0, []),
  agent("a10", "wm3", "Weekly Invoice Job", "terminated", 45, ["generate the weekly invoice batch"]),
  agent("a12", "w3", "Search Facets", "finished", 60 * 5, ["add size and color facets to search"]),
  agent("a11", "w0", "Old Spike", "finished", 60 * 24 * 6, ["spike on an image CDN"], { archived: true }),
  // The leads (S17, S26), so the sidebar shows their pets and one calls you.
  agent("lead0", "w0", "Lead storefront", "finished", 3, ["[observatory] finished: Sequential Cart Sync on cart-sync"], { model: "sonnet" }),
  agent("lead1", "wm0", "Lead marketing-site", "finished", 40, ["[observatory] finished: Lighthouse Fixes on main"], { model: "sonnet", alive: false }),
  agent("lead4", "wm3", "Lead billing-api", "finished", 8, ["[observatory] failed: Weekly Invoice Job on main"], { model: "sonnet", unseen: true }),
  // Just started in a folder Claude Code hasn't seen, so it's asking to
  // trust it before its first turn.
  agent("lead6", "wm4", "Lead design-system", "running", 0, ["[observatory] You're the lead for design-system."], { model: "sonnet" }),
  agent("leadtop", "wm5", "Lead", "finished", 15, ["[observatory] leads: Lead storefront, Lead marketing-site, Lead billing-api"], { model: "opus" }),
];

/** Each mock lead's project and its chat (S29): what was said to it, by
 *  you or by the app, and what it said, after its starting prompt. */
type Said = { you: string; ago: number } | { said: string; ago: number };
const LEADS: Record<string, { project: string | null; said: string[]; chat?: Said[] }> = {
  lead0: {
    project: "p0",
    chat: [
      { you: "Add size and color facets to search, and open a PR when it's green.", ago: 60 * 7 },
      {
        said: "Starting that on a new branch. The brief points it at `src/search/facets.ts`, says what done looks like, and tells it to run `npm test` before it opens the PR.\n\nSTART search-facets: Add size and color facets to the search page. They live in src/search/facets.ts. Done is both facets filtering results, with tests. Run npm run build && npm test, then open a PR.",
        ago: 60 * 7,
      },
      { you: "[observatory] started search-facets (agent a12)", ago: 60 * 7 - 1 },
      { you: "[observatory] PR merged #121: Search Facets on search-facets (agent a12): merged", ago: 60 * 5 },
      { you: "Cart sync races when two tabs are open. Make it apply one update at a time.", ago: 40 },
      { said: "On it. The new thread is on `cart-sync`, and I'll keep an eye on its checks.\n\nSTART cart-sync: Make cart sync apply one update at a time; two tabs race in src/cart/sync.ts. Done is a test with two tabs. Run the checks, then open a PR.", ago: 40 },
      { you: "[observatory] started cart-sync (agent a2)\n[observatory] CI failed #128: Sequential Cart Sync on cart-sync (agent a2): e2e", ago: 20 },
      { said: "The cart-sync thread's `e2e` check failed on the two-tab test. I've told it to run the e2e suite and push the fix.\n\nNUDGE a2: CI failed on e2e. Run npm run e2e, fix the two-tab test and push.", ago: 19 },
      { you: "[observatory] nudged a2\n[observatory] finished: Sequential Cart Sync on cart-sync (agent a2): Needs review of the redirect", ago: 4 },
    ],
    said: [
      "Sequential Cart Sync finished and opened PR #61. Sync applied every update with `Promise.all`, so two tabs raced; now a worker applies one update at a time:\n\n```ts\nfor (const update of pending) {\n  await this.apply(update);\n}\n```\n\nThe tests pass, and I've written it into my notes. Search Facets is still waiting on review, and Invoice Webhooks is working.\n\nASK_USER: should a cart sync that fails three times stop and tell you, or keep retrying in the background? Nothing in the notes says.\n\nASK merge #128: the e2e fix is pushed, and you asked for this",
    ],
  },
  // A decision, then an update landing after it: its buttons still take taps.
  lead1: {
    project: "p1",
    chat: [
      { you: "Why is the hero so slow to paint?", ago: 30 },
      {
        said: "The hero image is 2.4 MB and isn't lazy-loaded.\n\n**Needs you**\n\n1. Shrink it now?  A START a task to serve it as AVIF at 1600px · B later\n\n🟠 Keep open: decision 1 is waiting on you.",
        ago: 29,
      },
      { you: "[observatory] finished: Lighthouse Fixes on main", ago: 5 },
    ],
    said: ["Lighthouse Fixes finished and merged. The hero redesign is waiting on you for a permission prompt.\n\n🟠 Keep open: the hero image decision is waiting on you."],
  },
  lead4: {
    project: "p4",
    said: [
      "Weekly Invoice Job stopped with an error: the batch hit a rate limit at invoice 214. I've noted it. It needs a retry with a smaller batch, which I can start for you to send.",
    ],
  },
  leadtop: {
    project: null,
    chat: [
      { you: "[observatory] leads: Lead storefront (/Users/dev/storefront), Lead marketing-site (/Users/dev/marketing-site), Lead billing-api (/Users/dev/billing-api)", ago: 60 * 9 },
      { said: "Morning. Three leads are running, six tasks are open, and two things are waiting on you. storefront has a question about failed cart syncs.", ago: 60 * 9 - 1 },
      { you: "Spend tonight on billing-api: the weekly invoice job should retry in smaller batches.", ago: 50 },
      { said: "Passed to the billing-api lead. It will start a thread for it and ask you before anything merges.\n\nPASS billing-api: Make the weekly invoice job retry in batches of 50 when it hits a rate limit.", ago: 50 },
      { you: "[observatory] passed to Lead billing-api", ago: 49 },
    ],
    said: [],
  },
};

/** Leads that haven't started their first turn, by project: no thread yet,
 *  and the folder trust prompt on screen until you pick a row. */
const FRESH_LEADS: Record<string, string> = { lead6: "p5" };
/** The row each fresh lead's trust prompt has marked, and whether it's been answered. */
const trustRow: Record<string, number> = {};
const trusted = new Set<string>();

function trustScreen(id: string): string {
  const row = trustRow[id] ?? 0;
  const opt = (n: number, label: string) => (n === row ? ` ${c(111, `❯ ${label}`)}` : `   ${label}`);
  return [
    c(215, "─".repeat(80)),
    ` ${bold("Accessing workspace:")}`,
    "",
    ` ${HOME}/design-system`,
    "",
    " Quick safety check: Is this a project you created or one you trust? (Like your",
    " own code, a well-known open source project, or work from your team). If not,",
    " take a moment to review what's in this folder first.",
    "",
    " Claude Code'll be able to read, edit, and execute files here.",
    "",
    ` ${c(244, "Security guide")}`,
    "",
    opt(0, "No, exit"),
    opt(1, "Yes, I trust this folder"),
    "",
    ` ${c(244, "Enter to confirm · Esc to cancel")}`,
    "",
  ].join("\r\n");
}

/** What you said to a mock lead and what it answered, after the canned start. */
const leadTalk: Record<string, { you: string; said: string; at: number }[]> = {};
const typedTo: Record<string, string> = {};

const LEAD_ANSWERS = [
  "Got it. I've written that into my notes, so I won't ask again, and I'll tell the next task that runs into it.",
  "That's in the project's CLAUDE.md under Checks: npm run build, then npm test. Source: CLAUDE.md, line 12.",
  "Nothing new since this morning. Ask me where something lives and I'll find it.",
  // A card, so a lead's card reply can be seen landing in the chat.
  "**Cart sync is fixed in #61, and #128 waits on one e2e test.**\n\n✅ Sync fix merged · 🟠 e2e failing · ⚪ Search Facets idle\n\nThe two-tab test still races on a slow runner. I've asked Sequential Cart Sync to rerun it with the queue on.\n\n**Needs you**\n1. Merge #128 once e2e passes?  A merge then · B wait for me\n\n**Details**\n- `src/cart/sync.ts` applies one update at a time\n- The e2e suite takes about 4 minutes",
];

/** The mock leads on their cards and in Settings, unless you've set your own. */
function seedLeads() {
  if (!Object.values(allCards()).some((c) => c.lead))
    for (const [id, project] of [...Object.entries(LEADS).map(([id, l]) => [id, l.project] as const), ...Object.entries(FRESH_LEADS)])
      if (project)
        saveLead(
          project,
          { agentId: id, model: "sonnet", notes: `~/.config/observatory/leads/${id}.md`, ...(id === "lead0" ? { level: 3 as const } : {}) },
          draftCard({ files: [], isGitRepo: true }),
        );
  seedLeadWork();
  seedBoard();
  const topLead = { agentId: "leadtop", model: "opus", notes: "~/.config/observatory/leads/top.md", path: "/Users/dev" };
  try {
    const saved = JSON.parse(localStorage.getItem("observatory.prefs") ?? "{}");
    if (!("topLead" in saved)) localStorage.setItem("observatory.prefs", JSON.stringify({ ...saved, topLead }));
  } catch {
    // The preview without storage has no top lead.
  }
  // The prefs may have loaded already, or may load after this.
  const apply = () => {
    if (!getState().prefs.topLead) setState((st) => ({ prefs: { ...st.prefs, topLead } }));
  };
  apply();
  setTimeout(apply, 500);
}

/** Who started whom, for the map (S38): storefront's lead started two of
 *  its threads and one of those started another; the top lead started the
 *  marketing-site hero straight away. The rest are yours. */
const LINEAGE: Record<string, Origin> = {
  a2: byLead("lead0"),
  a12: byLead("lead0"),
  a3: byThread("a2"),
  a6: byTop("leadtop"),
  a10: byLead("lead4"),
};

function seedLineage() {
  reloadLineage();
  let rec = lineageRecord();
  const at = now - 60 * min;
  if (rec.since === undefined) rec = { ...rec, since: now - 24 * 60 * min };
  for (const a of agents) if (!rec.entries[a.id] || LINEAGE[a.id]) rec = withStart(rec, a.id, LINEAGE[a.id] ?? byYou(), at);
  saveLineage(rec);
}

/** The traffic log as the preview has it (S39): four talks, the newest
 *  still live, timed from when it's read so the map always has some. */
export function mockTraffic(at = Date.now()): TrafficEntry[] {
  const ago = (m: number) => at - m * min;
  return [
    { at: ago(14), from: "leadtop", to: "a6", kind: "handoff", text: "Started: rework the hero so the pricing grid leads" },
    { at: ago(6), from: "lead0", to: "lead4", kind: "ask", text: "Do the invoice webhooks need the cart id yet?" },
    { at: ago(1.5), from: "a2", to: "lead0", kind: "ask", text: "Did we settle on a queue, not a lock, for cart sync?" },
    { at: ago(0.6), from: "a3", to: "lead0", kind: "update", text: "Done: backoff caps at 30s, tests pass" },
  ];
}

/** What storefront's lead started (S28), for its chat's task cards and
 *  its ask: two tasks off a Dispatch batch already taken off the board,
 *  each reply already acted on, so the preview never runs them again. */
function seedLeadWork() {
  // Seeded once; an older preview's records, from before replies had times, again.
  if (leadActs().tasks.some((t) => t.replyAt !== undefined)) return;
  const at = (ago: number) => now - ago * min;
  const task = (id: string, agentId: string, text: string, ago: number) =>
    ({ id, sourceItemIds: [], text, target: "project", projectId: "p0", confidence: 1, planCheckpoint: false, context: [], state: "launched", lane: null, agentId, launchedAt: at(ago) }) as unknown as BatchTask;
  try {
    const saved = JSON.parse(localStorage.getItem("observatory.dispatch.batches") ?? "{}");
    const batches = Array.isArray(saved.batches) ? saved.batches : [];
    const mine: Batch = { id: "mock-lead-batch", at: at(60 * 7), dismissed: true, tasks: [task("mlt1", "a12", "Add size and color facets", 60 * 7), task("mlt2", "a2", "Apply cart updates one at a time", 40)] };
    localStorage.setItem("observatory.dispatch.batches", JSON.stringify({ batches: [...batches.filter((b: Batch) => b.id !== mine.id), mine] }));
    reloadBatches();
  } catch {
    // The preview without storage shows the lead's chat without its tasks.
  }
  const ask = { kind: "ask" as const, what: "merge" as const, pr: 128, why: "the e2e fix is pushed, and you asked for this" };
  // The entry numbers of the replies in lead0's chat, from leadTranscript().
  const reply = { facets: 2, cart: 6, nudge: 8, last: 10 };
  // And their times, as leadTranscript() gives them.
  const said = (ago: number) => Math.round(now / 1000) - ago * 60;
  const when = { facets: said(60 * 7), cart: said(40), nudge: said(19), last: Math.round((now - 3 * min) / 1000) };
  updateLeadActs(() => ({
    acted: { lead0: reply.last, leadtop: 4 },
    tasks: [
      { leadId: "lead0", projectId: "p0", batchId: "mock-lead-batch", taskId: "mlt1", branch: "search-facets", at: at(60 * 7), n: reply.facets, replyAt: when.facets, agentId: "a12", told: true },
      { leadId: "lead0", projectId: "p0", batchId: "mock-lead-batch", taskId: "mlt2", branch: "cart-sync", at: at(40), n: reply.cart, replyAt: when.cart, agentId: "a2", told: true },
    ],
    history: [
      { leadId: "lead0", n: reply.facets, at: when.facets, lines: ["Started search-facets"], asks: [] },
      { leadId: "lead0", n: reply.cart, at: when.cart, lines: ["Started cart-sync"], asks: [] },
      { leadId: "lead0", n: reply.nudge, at: when.nudge, lines: ["Nudged Sequential Cart Sync"], asks: [] },
      { leadId: "lead0", n: reply.last, at: when.last, lines: [], asks: [ask] },
    ],
    outcomes: { lead0: { n: reply.last, at: when.last, lines: [], asks: [ask] } },
  }));
}

/** A long, many-sentence task, as a to-do list item often is: the board
 *  shows its first line as the title and keeps the rest out of the way. */
const LONG_TASK = [
  "Review draft PR #121 \"Size and color facets\" (branch `search-facets`) and get it ready to merge.",
  "Check out `search-facets` (`gh pr checkout 121`) and do all work on that branch. Read every commit against main for correctness, and hold them to the repo's CLAUDE.md: src/search has no dependencies on the UI, and facet counts come from the index, never from a second query. Anything that would change how results rank, or that needs the owner's choice, goes in a PR comment instead of a fix.",
  "Run `npm run build && npm test` and make sure both pass. Fix any real problems with small commits pushed to `search-facets`. When it's clean, mark the PR ready for review (`gh pr ready 121`) and post a short review summary as a PR comment. Don't merge. Finish with what you found, what you fixed, and whether it's safe to merge.",
].join("\n\n");

/** The Dispatch board's demo (S1 of the board overhaul): three live batches
 *  with a task in every state the board shows. Written again on each load so
 *  the times stay fresh, unless you've dismissed one. Every slot is taken
 *  (four tasks' sessions plus the design-system lead), so the pending ones
 *  stay pending; billing-api's card has a $1 daily budget, so its task is
 *  held. */
function seedBoard() {
  const at = (ago: number) => now - ago * min;
  const base = { sourceItemIds: [], confidence: 1, planCheckpoint: false, context: [], lane: null };
  const task = (id: string, text: string, extra: Partial<BatchTask>): BatchTask =>
    ({ ...base, id, text, target: "project", ...extra }) as BatchTask;
  const launched = (agentId: string, ago: number, projectId = "p0") =>
    ({ state: "launched", agentId, projectId, launchingAt: at(ago), launchedAt: at(ago) }) as Partial<BatchTask>;
  try {
    const p4 = cardFor("p4");
    if (p4 && p4.dailyBudget === undefined) saveCard("p4", { ...p4, dailyBudget: 1 });
  } catch {
    // Without the card the held task shows as waiting for a slot.
  }
  const today: Batch = {
    id: "mock-board-today",
    at: at(35),
    tasks: [
      task("mbt1", "Accept unicode product names in URL slugs, and plan it first", { ...launched("a5", 100), planCheckpoint: true }),
      task("mbt2", "Make cart sync apply one update at a time", launched("a2", 30)),
      task("mbt3", "Rework the hero so the pricing grid leads", { ...launched("a6", 30, "p1"), mode: "existing_chat" }),
      task("mbt4", "Why does search ignore synonyms like tee and t-shirt?", launched("a1", 25)),
      task(
        "mbt5",
        "Handle invoice.paid webhooks idempotently.\n\nStripe retries a webhook until it gets a 2xx, so the same invoice.paid can arrive two or three times. Store the event id in a processed_events table inside the same transaction that marks the invoice paid, and return 200 early when it's already there. Add a test that delivers the same event twice and checks the invoice is paid once and only one receipt email goes out.\n\nDon't touch the subscription webhooks; they're next week's job.",
        { ...launched("a4", 20), mode: "new_worktree" },
      ),
      task("mbt6", "Backfill last month's order events into the warehouse", { state: "pending", projectId: "p6" }),
      task("mbt7", "Retry the weekly invoice job in batches of 50", { state: "pending", projectId: "p4" }),
      task("mbt8", "Call the payment provider about the chargeback fee", { state: "listed", target: "you" }),
    ],
  };
  const morning: Batch = {
    id: "mock-board-morning",
    at: at(60 * 5),
    tasks: [
      task("mbm1", "Add a share sheet for product pages", {
        state: "failed",
        projectId: "p3",
        mode: "new_worktree",
        note: "The daemon refused it: a branch named share-sheet already exists.",
      }),
      task("mbm2", "Sort the receipts folder into this year's tax categories", {
        state: "blocked",
        target: "home",
        note: "No Home is set. Pick one from the sidebar.",
        blockedOnHome: homeSignature(allCards()),
        blockedAt: now,
      }),
      task("mbm3", "Generate the weekly invoice batch", launched("a10", 60 * 5, "p4")),
      task("mbm4", "Add exponential backoff when a cart sync fails", launched("a3", 60 * 5)),
      task("mbm5", LONG_TASK, launched("a12", 60 * 5)),
    ],
  };
  const yesterday: Batch = {
    id: "mock-board-yesterday",
    at: at(60 * 26),
    tasks: [
      task("mby2", "Add a cmd+k menu for orders", { ...launched("a8", 60 * 26, "p2"), done: true }),
      task("mby3", "Spike on an image CDN", launched("a11", 60 * 26)),
      task("mby4", "Try lazy-loading the reviews widget", launched("a-gone", 60 * 26, "p1")),
    ],
  };
  try {
    const saved = JSON.parse(localStorage.getItem("observatory.dispatch.batches") ?? "{}");
    const batches: Batch[] = Array.isArray(saved.batches) ? saved.batches : [];
    const demo = [today, morning, yesterday].map((b) => (batches.find((x) => x.id === b.id)?.dismissed ? { ...b, dismissed: true } : b));
    const ids = new Set(demo.map((b) => b.id));
    localStorage.setItem("observatory.dispatch.batches", JSON.stringify({ batches: [...batches.filter((b) => !ids.has(b.id)), ...demo] }));
    reloadBatches();
  } catch {
    // The preview without storage has an empty board.
  }
}

const DEMO = [
  "\x1b[38;5;111m╭──────────────────────────────────────────────╮\x1b[0m",
  "\x1b[38;5;111m│\x1b[0m \x1b[1m✻ Claude Code\x1b[0m                                 \x1b[38;5;111m│\x1b[0m",
  `\x1b[38;5;111m│\x1b[0m   cwd: ${"~/code/storefront".padEnd(38)} \x1b[38;5;111m│\x1b[0m`,
  "\x1b[38;5;111m╰──────────────────────────────────────────────╯\x1b[0m",
  "",
  "\x1b[38;5;244m>\x1b[0m make cart sync apply one update at a time",
  "",
  "\x1b[38;5;215m●\x1b[0m I'll read the sync module first.",
  "",
  "  \x1b[1mRead\x1b[0m(src/cart/sync.ts)",
  "  \x1b[38;5;244m⎿  Read 168 lines\x1b[0m",
  "",
  "\x1b[38;5;215m●\x1b[0m Sync applies every update with Promise.all, so they race.",
  "  I'll switch it to a worker that applies the next update",
  "  when the current one settles.",
  "",
  "\x1b[38;5;215m●\x1b[0m I sketched the checkout first: the mockup is at",
  "  mockups/checkout.html, and the plan is in docs/checkout-plan.md.",
  "",
  "  \x1b[1mUpdate\x1b[0m(src/cart/sync.ts)",
  "  \x1b[32m+  for (const update of pending) {\x1b[0m",
  "  \x1b[32m+    await this.apply(update);\x1b[0m",
  "  \x1b[31m-  await Promise.all(pending.map((u) => this.apply(u)));\x1b[0m",
  "",
  "\x1b[48;5;236m Do you want to make this edit to sync.ts?                  \x1b[0m",
  "\x1b[48;5;236m \x1b[38;5;111m❯ 1. Yes\x1b[0m\x1b[48;5;236m                                                  \x1b[0m",
  "\x1b[48;5;236m   2. Yes, and don't ask again this session                 \x1b[0m",
  "\x1b[48;5;236m   3. No, and tell Claude what to do differently (esc)      \x1b[0m",
  "",
].join("\r\n");

const c = (n: number, t: string) => `\x1b[38;5;${n}m${t}\x1b[0m`;
const bold = (t: string) => `\x1b[1m${t}\x1b[0m`;

/** Each session's own canned screen: its folder, its last prompt, and what
 *  an agent in its state shows — so switching sessions in the preview looks
 *  like switching sessions. The queue agent keeps the hand-written one. */
function screenFor(session: SessionRef): string {
  const s = getState();
  if ("Agent" in session && session.Agent === "a2") return DEMO;
  if ("Agent" in session && FRESH_LEADS[session.Agent] && !trusted.has(session.Agent)) return trustScreen(session.Agent);
  const tab = "Terminal" in session ? s.terminals[session.Terminal] : undefined;
  const agent = "Agent" in session ? s.agents[session.Agent] : undefined;
  const wt = s.worktrees[agent?.worktree_id ?? tab?.worktree_id ?? ""];
  const cwd = (wt?.path ?? "~").replace(/^\/Users\/[^/]+/, "~");
  if (tab) {
    const cmd = tab.run_command;
    return [
      `${c(111, cwd)} ${c(244, "❯")} ${cmd ?? ""}`,
      ...(cmd
        ? ["", `  ${c(36, "VITE")} v6.2.0  ready in ${bold("412")} ms`, "", `  ${c(114, "➜")}  ${bold("Local")}:   ${c(36, "http://localhost:5173/")}`, `  ${c(244, "➜  Network: use --host to expose")}`]
        : []),
      "",
    ].join("\r\n");
  }
  if (!agent) return "";
  const prompt = agent.recent_prompts[agent.recent_prompts.length - 1]?.text ?? "";
  const box = [
    c(111, "╭──────────────────────────────────────────────╮"),
    `${c(111, "│")} ${bold("✻ Claude Code")}                                 ${c(111, "│")}`,
    `${c(111, "│")}   cwd: ${cwd.padEnd(38).slice(0, 38)} ${c(111, "│")}`,
    c(111, "╰──────────────────────────────────────────────╯"),
    "",
  ];
  const topic = prompt.split(" ").slice(0, 4).join(" ");
  const body =
    agent.status === "needs_feedback"
      ? [
          `${c(215, "●")} I'll start with the layout, then the styles.`,
          "",
          c(111, "────────────────────────────────────────────────────"),
          ` ${bold("Bash command")}`,
          "",
          "   npm run build && npx playwright test pricing.spec.ts",
          "",
          `   ${c(244, "Build the site and run the pricing page tests")}`,
          "",
          " Do you want to proceed?",
          ` ${c(111, "❯ 1. Yes")}`,
          "   2. Yes, and don't ask again for npm run build commands",
          "   3. No, and tell Claude what to do differently (esc)",
        ]
      : agent.status === "running"
        ? [
            `${c(215, "●")} Looking at how ${topic} fits in first.`,
            "",
            `  ${bold("Search")}(pattern: "export", path: "src")`,
            `  ${c(244, "⎿  Found 14 files")}`,
            `  ${bold("Read")}(src/index.ts)`,
            `  ${c(244, "⎿  Read 96 lines")}`,
            "",
            `${c(215, "✻")} ${c(215, "Working…")} ${c(244, "(38s · esc to interrupt)")}`,
          ]
        : agent.status === "finished"
          ? [
              `${c(215, "●")} Done: ${topic}.`,
              "",
              `  ${c(114, "✓")} Changes made and tests pass.`,
              `  ${c(114, "✓")} Ready to commit.`,
              "",
              `${c(244, ">")} `,
            ]
          : [`${c(244, ">")} `];
  return [...box, prompt ? `${c(244, ">")} ${prompt}` : "", "", ...body, ""].join("\r\n");
}

type PtyHandler = (
  chunk: { session: SessionRef; replay: boolean; seq: number; data: string },
  bytes: Uint8Array,
) => void;

/** Mock agents created this session, for which ones stop to ask. */
let created = 0;

/** End a mock agent's turn in `ms`, if it's still running then. */
function turnEnds(id: string, status: AgentStatus, ms: number) {
  setTimeout(() => {
    const cur = getState().agents[id];
    if (cur?.status === "running") {
      setState((s) => ({ agents: { ...s.agents, [id]: { ...cur, status, status_changed_at: Date.now() } } }));
    }
  }, ms);
}

export function startMock(handlers: Map<string, PtyHandler>) {
  setState({
    link: { state: "connected", daemonPid: 0 },
    loaded: true,
    projects: byId(fromDaemon(projects)),
    worktrees: byId(worktrees),
    agents: byId(agents),
    terminals: {},
    selectedProject: "p0",
    selectedSession: { Agent: "a2" },
    epoch: 1,
    snapshots: 1,
  });
  seedLeads();
  seedLineage();
  // Answer every attach with the canned screen.
  let runSeq = 0;
  return (variant: string, body: Record<string, unknown> | undefined): EntityId | { error: string } | null | void => {
    if (variant === "StartRun" && body) {
      const wt = worktrees.find((w) => w.id === body.worktree);
      // storefront has a run command; the rest show the setup dialog.
      if (!wt || wt.project_id !== "p0") {
        return { error: "no run command for this worktree — set one in Settings (s) → Project, or add .nebula.json with {\"run\": \"npm run dev\"}" };
      }
      const id = `run-${wt.id}`;
      const term = { id, worktree_id: wt.id, name: "run", sort_order: 0, alive: true, run_command: "npm run dev" };
      setState((s) => ({ terminals: { ...s.terminals, [id]: term } }));
      runSeq = 0;
      return { Terminal: id };
    }
    // Row menu requests, so the preview shows their effect.
    const agentId = body?.id as string | undefined;
    if (variant === "RenameAgent" && agentId) {
      setState((s) => ({ agents: { ...s.agents, [agentId]: { ...s.agents[agentId], name: String(body!.name) } } }));
      return null;
    }
    // Opening a thread whose turn ended unseen marks it seen, as the daemon does.
    if (variant === "MarkAgentSeen" && agentId && getState().agents[agentId]?.unseen) {
      setState((s) => ({ agents: { ...s.agents, [agentId]: { ...s.agents[agentId], unseen: false } } }));
      return null;
    }
    if ((variant === "ArchiveAgent" || variant === "UnarchiveAgent") && agentId) {
      const archived = variant === "ArchiveAgent";
      setState((s) => ({ agents: { ...s.agents, [agentId]: { ...s.agents[agentId], archived } } }));
      return null;
    }
    if (variant === "DeleteAgent" && agentId) {
      setState((s) => {
        const agents = { ...s.agents };
        delete agents[agentId];
        return { agents };
      });
      return null;
    }
    if (variant === "CreateWorktree" && body) {
      const id = `wf${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
      const project = getState().projects[String(body.project)];
      const wt: Worktree = {
        id,
        project_id: String(body.project),
        path: `${project?.repo_path ?? HOME}-worktrees/${body.branch}`,
        branch: String(body.branch),
        is_main: false,
        sort_order: 100,
      };
      worktrees.push(wt);
      setState((s) => ({ worktrees: { ...s.worktrees, [id]: wt } }));
      return { Worktree: id };
    }
    if (variant === "CreateAgent" && body) {
      const id = `af${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
      const prompt = body.starting_prompt ? [String(body.starting_prompt)] : [];
      const a = agent(id, String(body.worktree), String(body.name), "running", 0, prompt, { kind: body.kind as Agent["kind"], issue_url: (body.issue_url as string | null) ?? null });
      setState((s) => ({ agents: { ...s.agents, [id]: { ...a, status_changed_at: Date.now() } } }));
      // Finish its turn a little later, so a Dispatch batch's next task can
      // be seen taking the freed slot. Every third one stops to ask you
      // something instead, for the board's inline answers.
      const asks = ++created % 3 === 0;
      turnEnds(id, asks ? "needs_feedback" : "finished", 12_000 + Math.random() * 8_000);
      return { Agent: id };
    }
    // Enter typed into an agent (a follow-up, a reply), or a choice picked
    // when it's asking: it takes another turn, and finishes it.
    if (variant === "SendInput" && body && "Agent" in (body.session as SessionRef)) {
      const id = (body.session as { Agent: string }).Agent;
      const cur = getState().agents[id];
      if (FRESH_LEADS[id] && !trusted.has(id)) {
        const k = String(body.data);
        if (k === "\x1b[B") trustRow[id] = 1;
        else if (k === "\x1b[A") trustRow[id] = 0;
        else if (k === "\r" && trustRow[id] === 1) trusted.add(id);
        else if (k === "\r" && cur) setState((s) => ({ agents: { ...s.agents, [id]: { ...cur, status: "finished", alive: false, status_changed_at: Date.now() } } }));
        return null;
      }
      const picked = cur?.status === "needs_feedback" && /^\d$/.test(String(body.data)), arrives = mockTyped(id, String(body.data));
      // A lead answers what was typed to it, when its turn ends.
      if (LEADS[id] && body.data !== "\r") typedTo[id] = String(body.data).replace(/\x1b\[20[01]~/g, "");
      if (cur && cur.status !== "running" && (body.data === "\r" || picked)) {
        setState((s) => ({ agents: { ...s.agents, [id]: { ...cur, status: "running", status_changed_at: Date.now() } } }));
        const ms = arrives ?? 6_000 + Math.random() * 4_000;
        if (LEADS[id] && typedTo[id]) {
          const talk = (leadTalk[id] ??= []);
          const you = typedTo[id];
          delete typedTo[id];
          setTimeout(() => talk.push({ you, said: LEAD_ANSWERS[talk.length % LEAD_ANSWERS.length], at: Math.round(Date.now() / 1000) }), ms - 200);
        }
        turnEnds(id, "finished", ms);
      }
      return null;
    }
    if (variant === "DeleteWorktree" && body) {
      const id = String(body.id);
      // Like git, it won't drop uncommitted work without force.
      const g = mockGitStatus(id);
      if (!body.force && g.staged + g.unstaged + g.untracked > 0)
        return { error: `'${g.branch}' contains modified or untracked files, use --force to delete it` };
      setState((s) => {
        const worktrees = { ...s.worktrees };
        delete worktrees[id];
        const agents = Object.fromEntries(Object.entries(s.agents).filter(([, a]) => a.worktree_id !== id));
        return { worktrees, agents };
      });
      return null;
    }
    if (variant === "StopRun" && body) {
      setState((s) => {
        const terminals = { ...s.terminals };
        for (const t of Object.values(terminals)) if (t.worktree_id === body.worktree && t.run_command) delete terminals[t.id];
        return { terminals };
      });
      return null;
    }
    if (variant === "TailOutput" && body && "Agent" in (body.session as SessionRef)) {
      const text = screenFor(body.session as SessionRef);
      return { end_seq: text.length, data: new TextEncoder().encode(text) } as unknown as EntityId;
    }
    if (variant === "TailOutput" && body) {
      // A dev server that prints its address a moment after starting.
      runSeq += 1;
      const text = runSeq < 2 ? "\x1b[36m> vite\x1b[0m\r\n" : "\r\n  \x1b[32m➜\x1b[0m  \x1b[1mLocal\x1b[0m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[0m\r\n";
      return { end_seq: runSeq * 100, data: new TextEncoder().encode(text) } as unknown as EntityId;
    }
    if (variant === "AddProject" && body) {
      const repo_path = String(body.path);
      // The demo's git repos live under HOME; anything else is a plain folder.
      if (!repo_path.startsWith(`${HOME}/`) && !body.create_missing) {
        return { error: `${repo_path} is not a git repository` };
      }
      const project: Project = {
        id: `p${Date.now()}`,
        name: repo_path.split("/").pop() || repo_path,
        repo_path,
        sort_order: 1000,
      };
      const [named] = fromDaemon([project]);
      setState((s) => ({ projects: { ...s.projects, [named.id]: named } }));
      return { Project: project.id };
    }
    if (variant !== "Attach" || !body) return;
    const session = body.session as SessionRef;
    const key = "Agent" in session ? `a:${session.Agent}` : `t:${session.Terminal}`;
    // Attaching wakes an agent that was put to sleep, as the daemon does.
    if ("Agent" in session && getState().agents[session.Agent]?.alive === false) {
      const id = session.Agent;
      setTimeout(() => setState((s) => (s.agents[id] ? { agents: { ...s.agents, [id]: { ...s.agents[id], alive: true } } } : {})), 800);
    }
    setTimeout(() => {
      const bytes = new TextEncoder().encode(screenFor(session));
      handlers.get(key)?.({ session, replay: true, seq: 0, data: "" }, bytes);
    }, 50);
  };
}

const clean = {
  branch: "main",
  head: "a1b2c3d",
  upstream: "origin/main",
  upstreamGone: false,
  ahead: 0,
  behind: 0,
  staged: 0,
  unstaged: 0,
  untracked: 0,
  conflicted: 0,
  insertions: 0,
  deletions: 0,
  baseAhead: null,
  lastCommit: { subject: "Initial commit", time: Math.round(now / 1000) - 86_400 },
};

/** A spread of git states: dirty, unpushed, never pushed, behind, clean. */
export function mockGitStatus(worktreeId: string): GitStatus {
  const wt = worktrees.find((w) => w.id === worktreeId);
  const base = { ...clean, branch: wt?.branch ?? "main" };
  switch (worktreeId) {
    case "w0":
      return { ...base, ahead: 2, lastCommit: { subject: "Accept unicode slugs", time: Math.round(now / 1000) - 3_600 } };
    case "w1":
      return { ...base, upstream: "origin/cart-sync", unstaged: 3, untracked: 1, insertions: 142, deletions: 37, baseAhead: 4 };
    case "w2":
      return { ...base, upstream: null, baseAhead: 3 };
    case "wm0":
      return { ...base, behind: 5 };
    case "w3":
      return { ...base, upstream: "origin/search-facets", upstreamGone: true, baseAhead: 2, untracked: 1 };
    case "wm2":
      return { ...base, upstreamGone: true };
    case "wm1":
      return { ...base, staged: 2, unstaged: 2, insertions: 186, deletions: 24 };
    default:
      return base;
  }
}

/** A month of plausible usage: heavier on the busy projects, a few sessions
 *  from outside nebula, and a burst in the last couple of hours. */
export function mockUsage(): UsageReport {
  const hourNow = Math.floor(now / 3_600_000) * 3600;
  const cwdOf = (a: Agent) => worktrees.find((w) => w.id === a.worktree_id)?.path ?? "/tmp";
  const sessions: { session: string; cwd: string; model: string; source: Agent["kind"]; weight: number }[] = [
    ...agents.map((a, i) => ({
      session: `s-${a.id}`,
      cwd: cwdOf(a),
      source: a.kind,
      model: a.kind === "codex" ? "gpt-6-astra" : i % 3 === 0 ? "claude-fable-5-1" : "claude-opus-5-5",
      weight: [5, 9, 3, 6, 2, 7, 1, 4, 0.5, 1.5, 0.8][i] ?? 1,
    })),
    { source: "claude", session: "0f3a9c12-outside", cwd: "/Users/dev/scratch/notes", model: "claude-haiku-4-5", weight: 1 },
  ];
  // A deterministic wobble instead of Math.random, so the preview is stable.
  const wobble = (n: number) => ((Math.sin(n * 12.9898) * 43758.5453) % 1 + 1) % 1;
  const buckets: UsageBucket[] = [];
  for (let h = 0; h < 30 * 24; h++) {
    const hour = hourNow - h * 3600;
    const local = new Date(hour * 1000).getHours();
    // Quiet overnight, except the last few hours so a 5-hour window is live.
    if (h >= 3 && (local < 8 || local > 23)) continue;
    sessions.forEach((s, i) => {
      const r = wobble(h * 31 + i);
      const recent = h < 3 ? 3 : 1;
      if (r > 0.18 * s.weight * recent) return;
      const scale = s.weight * (0.5 + r) * recent;
      buckets.push({
        hour,
        session: s.session,
        cwd: s.cwd,
        source: s.source,
        model: s.model,
        input: Math.round(400 * scale),
        output: Math.round(9_000 * scale),
        cacheWrite5m: 0,
        cacheWrite1h: s.source === "claude" ? Math.round(40_000 * scale) : 0,
        cacheRead: Math.round(600_000 * scale),
        responses: Math.round(12 * scale) + 1,
      });
    });
  }
  return { sources: [
    { source: "claude", roots: ["~/.claude/projects"], files: 36, status: "available" },
    { source: "codex", roots: ["~/.codex/sessions"], files: 6, status: "available" },
    { source: "pi", roots: ["~/.pi/agent/sessions"], files: 0, status: "empty" },
    { source: "open_code", roots: ["~/.local/share/opencode/opencode.db"], files: 0, status: "empty" },
    ...(["cursor", "muse", "grok", "custom"] as const).map((source) => ({ source, roots: [], files: 0, status: "unsupported" as const })),
  ], files: 42, buckets: buckets.sort((a, b) => a.hour - b.hour),
  // Codex's own windows, as its session logs report them (resets.ts).
  rateLimits: [
    { source: "codex", window: "primary", windowMinutes: 300, usedPercent: 64, resetsAt: Math.floor(now / 1000) + 2 * 3600 + 14 * 60, seenAt: Math.floor(now / 1000) - 120 },
    { source: "codex", window: "secondary", windowMinutes: 10080, usedPercent: 23, resetsAt: Math.floor(now / 1000) + 4 * 86400 + 6 * 3600, seenAt: Math.floor(now / 1000) - 120 },
  ] };
}

/** A handful of launchd agents in each state the Automations view shows. */
export function mockAutomations(): AutomationsReport {
  const loaded = (label: string, extra: string) =>
    `gui/501/${label} = {\n\tstate = not running\n\truns = 40\n${extra}\n}`;
  const job = (label: string, plist: RawJob["plist"], launchctl: string, ago: number | null, tail: string[]): RawJob => ({
    label,
    plistPath: `/Users/dev/Library/LaunchAgents/${label}.plist`,
    plist: { Label: label, ProgramArguments: ["/bin/bash", `/Users/dev/.local/bin/${label.split(".").pop()}`], StandardErrorPath: `/Users/dev/Library/Logs/${label}.log`, ...plist },
    launchctl,
    lastWrite: ago == null ? null : now - ago * 60_000,
    tail,
  });
  return {
    config: JSON.stringify({ jobs: [{ label: "com.dev.notes-sync", name: "Notes sync", statusCommand: "notes-sync --status" }] }),
    jobs: [
      job("com.dev.notes-sync", { StartInterval: 300, WatchPaths: ["/Users/dev/notes/TODO.md"] }, loaded("com.dev.notes-sync", "\tlast exit code = 0"), 3, ["synced 4 notes", "synced 0 notes"]),
      job("com.dev.backup", { StartCalendarInterval: { Hour: 2, Minute: 30 } }, loaded("com.dev.backup", "\tlast exit code = 1"), 600, ["rsync: connection unexpectedly closed", "rsync error: error in rsync protocol data stream (code 12)"]),
      job("com.dev.inbox-watch", { StartInterval: 120 }, loaded("com.dev.inbox-watch", "\tlast exit code = 0"), 25, ["checked inbox: nothing new"]),
      job("com.dev.old-reminder", { StartInterval: 3600 }, 'Bad request.\nCould not find service "com.dev.old-reminder" in domain for user gui: 501', 4000, ["sent reminder"]),
      job("ai.dev.gateway", { KeepAlive: true }, loaded("ai.dev.gateway", "\tpid = 4242\n\tlast exit code = (never exited)"), 1, ["listening on :8642"]),
      job("ai.dev.indexer", { KeepAlive: true }, loaded("ai.dev.indexer", "\tpid = 4310\n\tlast exit code = (never exited)"), 3, ["indexed 412 files", "sqlite3.OperationalError: disk I/O error"]),
      job("com.google.keystone.agent", { StartInterval: 3600 }, loaded("com.google.keystone.agent", "\tlast exit code = 0"), 10, []),
    ],
  };
}

/** A small change set per demo worktree, as git.rs would report it. */
export function mockDiff(worktreeId: string, scope: "uncommitted" | "branch") {
  const sync = [
    "diff --git a/src/cart/sync.ts b/src/cart/sync.ts",
    "index 3b18e51..a9d2c10 100644",
    "--- a/src/cart/sync.ts",
    "+++ b/src/cart/sync.ts",
    "@@ -12,14 +12,19 @@ export class CartSync {",
    "   private pending: CartUpdate[] = [];",
    "   private running = false;",
    " ",
    "-  async flush() {",
    "-    await Promise.all(this.pending.map((u) => this.apply(u)));",
    "-    this.pending = [];",
    "+  /** Apply queued updates one at a time, in the order they arrived. */",
    "+  async flush() {",
    "+    if (this.running) return;",
    "+    this.running = true;",
    "+    try {",
    "+      while (this.pending.length) {",
    "+        const update = this.pending.shift()!;",
    "+        await this.apply(update);",
    "+      }",
    "+    } finally {",
    "+      this.running = false;",
    "+    }",
    "   }",
    " ",
    "   private async apply(update: CartUpdate) {",
    "     const res = await fetch(`/api/cart/${update.id}`, {",
    "diff --git a/src/cart/sync.test.ts b/src/cart/sync.test.ts",
    "new file mode 100644",
    "index 0000000..5e1c309",
    "--- /dev/null",
    "+++ b/src/cart/sync.test.ts",
    "@@ -0,0 +1,9 @@",
    "+import { CartSync } from './sync';",
    "+",
    "+test('applies updates in order', async () => {",
    "+  const seen: number[] = [];",
    "+  const sync = new CartSync((u) => seen.push(u.id));",
    "+  sync.push({ id: 1 }, { id: 2 }, { id: 3 });",
    "+  await sync.flush();",
    "+  expect(seen).toEqual([1, 2, 3]);",
    "+});",
    "diff --git a/src/cart/legacy.ts b/src/cart/legacy.ts",
    "deleted file mode 100644",
    "index 77aa0f1..0000000",
    "--- a/src/cart/legacy.ts",
    "+++ /dev/null",
    "@@ -1,3 +0,0 @@",
    "-// Kept for the old checkout flow.",
    "-export const LEGACY_SYNC = true;",
    "-export default LEGACY_SYNC;",
    "",
  ].join("\n");
  const committed = [
    "diff --git a/src/cart/retry.ts b/src/cart/retry.ts",
    "index 1d2e3f4..5a6b7c8 100644",
    "--- a/src/cart/retry.ts",
    "+++ b/src/cart/retry.ts",
    "@@ -1,5 +1,8 @@",
    " export async function retry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {",
    "-  return fn();",
    "+  for (let i = 0; ; i++) {",
    "+    try { return await fn(); }",
    "+    catch (e) { if (i + 1 >= tries) throw e; await sleep(2 ** i * 250); }",
    "+  }",
    " }",
    "",
  ].join("\n");
  const dirty = worktreeId === "w1" || worktreeId === "wm1";
  return {
    patch: (dirty ? sync : "") + (scope === "branch" && worktreeId !== "wm1" ? committed : ""),
    untracked: dirty ? [{ path: "notes/cart-sync.md", text: "# Cart sync\n\nOne update at a time.\n", size: 36 }] : [],
    truncated: false,
    against: scope === "branch" ? "3f9a2c1" : "HEAD",
  };
}

/** A spread of pull request states for the demo branches. */
export function mockPr(worktreeId: string) {
  const base = { url: "https://github.com/acme/storefront/pull/", isDraft: false, mergeable: "MERGEABLE", reviewDecision: "" };
  switch (worktreeId) {
    case "w1":
      return {
        kind: "found" as const,
        pr: withMockReview({
          ...base,
          number: 128,
          url: base.url + 128,
          title: "Apply cart updates sequentially",
          state: "OPEN",
          reviewDecision: "CHANGES_REQUESTED",
          statusCheckRollup: [
            { name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
            { name: "e2e", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/acme/storefront/actions/runs/9876/job/54321" },
          ],
        }),
      };
    case "w3":
      return {
        kind: "found" as const,
        pr: { ...base, number: 121, url: base.url + 121, title: "Search facets", state: "MERGED", headRefOid: "a1b2c3d", reviewDecision: "APPROVED", statusCheckRollup: [] },
      };
    default:
      return { kind: "none" as const };
  }
}

/** Which files the preview's threads changed, for the uncommitted view: in
 *  cart-sync, Sequential Cart Sync wrote the sync and its test, and Sync
 *  Retry Backoff touched sync.ts earlier; the notes file is no thread's. */
export function mockThreadEdits(s: State, sessions: string[]): Record<string, ThreadEdit[]> {
  const now = Math.floor(Date.now() / 1000);
  const at = (id: string) => s.worktrees[s.agents[id]?.worktree_id ?? ""]?.path ?? "";
  const plan: Record<string, ThreadEdit[]> = {
    a2: [
      { path: `${at("a2")}/src/cart/sync.ts`, at: now - 4 * 60 },
      { path: `${at("a2")}/src/cart/sync.test.ts`, at: now - 5 * 60 },
    ],
    a3: [{ path: `${at("a3")}/src/cart/sync.ts`, at: now - 12 * 60 }],
    a8: [{ path: `${at("a8")}/src/cart/sync.ts`, at: now - 3 * 3600 }],
  };
  const out: Record<string, ThreadEdit[]> = {};
  for (const a of Object.values(s.agents)) {
    if (a.session_id && sessions.includes(a.session_id) && plan[a.id]) out[a.session_id] = plan[a.id];
  }
  return out;
}


/** A latest turn for the summary strip, for the threads the demo has a story for. */
export function mockTurn(s: State, agentId: string): Turn | null {
  const a = s.agents[agentId];
  const root = s.worktrees[a?.worktree_id ?? ""]?.path ?? "";
  const now = Math.floor(Date.now() / 1000);
  const step = (tool: string, target: string, ok: boolean | null = true, note: string | null = null, ago = 60): TurnStep => ({
    tool,
    target,
    note,
    ok,
    at: now - ago,
  });
  const turns: Record<string, Omit<Turn, "number" | "dropped" | "interrupted">> = {
    a1: {
      prompt: "why does search ignore synonyms like tee and t-shirt?",
      started: now - 140,
      last: now - 5,
      steps: [
        step("Grep", "synonym"),
        step("Read", `${root}/src/search/analyzer.ts`),
        step("Read", `${root}/src/search/index.ts`),
        step("Edit", `${root}/src/search/analyzer.ts`),
        step("Bash", "npm test -- search", null, "Run the search tests", 5),
      ],
      said: "The analyzer drops the synonym filter when the index is rebuilt. I've put it back and I'm running the search tests.",
    },
    a2: {
      prompt: "make cart sync apply one update at a time",
      started: now - 9 * 60,
      last: now - 4 * 60,
      steps: [
        step("Read", `${root}/src/cart/sync.ts`),
        step("Edit", `${root}/src/cart/sync.ts`),
        step("Write", `${root}/src/cart/sync.test.ts`),
        step("Bash", "npm test -- cart", true, "Run the cart tests"),
        step("Bash", "npm run lint", false, "Lint the change"),
        step("AskUserQuestion", "Lint flags the new worker's unused retry option. Remove it, or keep it for the backoff task?", null),
      ],
      said: "Lint flags the new worker's unused retry option. Remove it, or keep it for the backoff task?",
    },
    a3: {
      prompt: "add exponential backoff when a cart sync fails",
      started: now - 31 * 60,
      last: now - 12 * 60,
      steps: [
        step("Read", `${root}/src/cart/sync.ts`),
        step("Edit", `${root}/src/cart/sync.ts`),
        step("Edit", `${root}/src/cart/backoff.ts`),
        step("Bash", "npm test", false, "Run the tests"),
        step("Edit", `${root}/src/cart/backoff.ts`),
        step("Bash", "npm test", true, "Run the tests"),
        step("Bash", "git commit -am 'Back off when a cart sync fails'", true, "Commit the change"),
      ],
      said: "Failed syncs now retry after 1s, 2s, 4s and so on, up to a minute, and the tests cover it. Committed on this branch; it isn't pushed yet.",
      saidEnd: "Committed on this branch; it isn't pushed yet.\n\n**🟠 Keep open:** the branch isn't pushed.",
    },
    // A Codex thread: its log reads the same way (codex_log.rs).
    a4: {
      prompt: "handle invoice.paid webhooks idempotently",
      started: now - 2 * 60,
      last: now - 10,
      steps: [
        step("Grep", "rg -n 'invoice.paid' src"),
        step("Read", `${root}/src/webhooks/stripe.ts`),
        step("Edit", `${root}/src/webhooks/stripe.ts`),
        step("Edit", `${root}/src/webhooks/seen.ts`),
        step("Bash", "npm test -- webhooks", null, null, 10),
      ],
      said: "Each event id is now recorded before the handler runs, so a redelivered invoice.paid is skipped. Running the webhook tests.",
    },
  };
  // A thread whose last reply says it's done, for the Close thread button.
  turns.a8 = {
    prompt: "add a cmd+k menu for orders",
    started: now - 4 * 3600,
    last: now - 3 * 3600,
    steps: [step("Edit", `${root}/src/orders/CommandMenu.tsx`), step("Bash", "npm test", true, "Run the tests")],
    said: "⌘K opens a menu of orders, filtered as you type. Merged as #12.",
    saidEnd: "⌘K opens a menu of orders, filtered as you type. Merged as #12.\n\n**✅ Safe to close.** Nothing left in this thread.",
  };
  // A thread going round the same failing build, for the queue's stuck flag.
  const fail = (ago: number, line: number) => ({
    ...step("Bash", "npm run build", false, "Build the app", ago),
    error: `Exit code 2\nsrc/search/facets.ts(${line},14): error TS2345: Argument of type 'string' is not assignable to parameter of type 'Facet'.`,
  });
  turns.a12 = {
    prompt: "add size and color facets to search",
    started: now - 6 * 3600,
    last: now - 5 * 3600,
    steps: [
      step("Edit", `${root}/src/search/facets.ts`),
      fail(5.8 * 3600, 41),
      step("Edit", `${root}/src/search/facets.ts`),
      fail(5.5 * 3600, 42),
      step("Edit", `${root}/src/search/facets.ts`),
      fail(5.1 * 3600, 44),
    ],
    said: "The build still fails on the facet type. I'll try another approach.",
  };
  const t = turns[agentId];
  return t ? { ...t, number: agentId === "a3" ? 3 : 1, dropped: 0, interrupted: false } : null;
}

/** A mock lead's thread: its start, what it said, and anything you've said to it since. */
function leadTranscript(s: State, agentId: string): Transcript {
  const a = s.agents[agentId];
  const at = Math.round((a?.status_changed_at ?? now) / 1000);
  const entries: TranscriptEntry[] = [];
  const add = (kind: TranscriptEntry["kind"], text: string, when = at) => entries.push({ n: entries.length, kind, text, at: when, steps: [] });
  const lead = LEADS[agentId];
  add("you", `You're the lead for ${lead.project ? (s.projects[lead.project]?.name ?? "this project") : "every project"}. Your notes live in ~/.config/observatory/leads/${agentId}.md.`, at - 60 * 60 * 10);
  for (const c of lead.chat ?? []) add("you" in c ? "you" : "claude", "you" in c ? c.you : c.said, Math.round(now / 1000) - c.ago * 60);
  if (!lead.chat) add("you", a?.recent_prompts[0]?.text ?? "[observatory] leads: ready");
  for (const said of lead.said) add("claude", said);
  for (const t of leadTalk[agentId] ?? []) {
    add("you", t.you, t.at);
    add("claude", t.said, t.at);
  }
  return { entries, dropped: 0 };
}

/** The reader's conversation, made from the demo's latest turns. */
export function mockTranscript(s: State, agentId: string): Transcript | null {
  if (FRESH_LEADS[agentId]) return null;
  if (LEADS[agentId]) return leadTranscript(s, agentId);
  // A long thread, for the Read view's timestamps, steps, diffs and media.
  if (agentId === "a5") return { entries: longThread(s.worktrees[s.agents.a5?.worktree_id ?? ""]?.path ?? HOME, Math.floor(now / 1000)), dropped: 0 };
  const turn = mockTurn(s, agentId);
  if (!turn) return null;
  const entries: TranscriptEntry[] = [];
  const add = (kind: TranscriptEntry["kind"], text = "", steps: TranscriptEntry["steps"] = []) =>
    entries.push({ n: entries.length, kind, text, at: turn.started, steps });
  // Two earlier turns, so the reader's fold and "since you left" line show.
  add("you", "Where does the cart get written when two tabs are open?");
  add("claude", "Both tabs write through `src/cart/sync.ts`. Each one sends its update as soon as it's made, so they can land out of order.");
  add("you", "Can you show me where it goes wrong?");
  add("claude", "It's the `Promise.all` in `applyAll`, at `src/cart/sync.ts:42`. Two updates start together, and whichever finishes last wins. The plan is in `checkout-plan.md`, my notes on the race are in `/private/tmp/claude-501/storefront/scratchpad/two-tab-race-notes.md`, and #128 has the first attempt.\n\n**Needs you**\n1. Fix it with a queue or a lock?  A queue · B lock\n2. Keep the old sync behind a flag?  A yes · B no");
  add("you", turn.prompt);
  add("claude", "I'll read the sync code first, then make the change and run the tests.");
  const half = Math.ceil(turn.steps.length / 2);
  // What each step changed or printed, so the reader's diffs show.
  const detail = (st: { tool: string; ok: boolean | null }) =>
    st.tool === "Edit"
      ? "- await Promise.all(pending.map((u) => this.apply(u)));\n+ for (const update of pending) {\n+   await this.apply(update);\n+ }"
      : st.tool === "Bash" && st.ok === false
        ? "FAIL src/cart/sync.test.ts\n  ✕ applies updates in order (12 ms)\n    Expected: [1, 2]\n    Received: [2, 1]"
        : undefined;
  add("steps", "", turn.steps.slice(0, half).map((st) => ({ tool: st.tool, target: st.target, ok: st.ok, detail: detail(st) })));
  add(
    "claude",
    "Sync applied every update with `Promise.all`, so they **raced**. Now a worker applies the next update when the current one settles:\n\n```ts\nfor (const update of pending) {\n  await this.apply(update);\n}\n```\n\n- Updates apply in order\n- A failure stops the queue instead of being lost",
  );
  add("steps", "", turn.steps.slice(half).map((st) => ({ tool: st.tool, target: st.target, ok: st.ok, detail: detail(st) })));
  if (turn.said) add("claude", turn.said);
  // A reply written as a card, so the reader's card shows in the demo.
  add(
    "claude",
    "**Cart sync applies one update at a time now, and the two-tab race is gone.**\n\n✅ Tests pass · 🟠 Not committed · ⚪ Dev server on :5173\n\nSync applied every update with `Promise.all`, so they **raced**. Now a worker applies the next update when the current one settles:\n\n```ts\nfor (const update of pending) {\n  await this.apply(update);\n}\n```\n\n**Needs you**\n1. Commit and push this?  A commit & push · B leave it for now\n2. Also cap retries at 30s?  A yes · B no\n\nI'd pick **1A, 2A**.\n\n**Details**\n\n| Pick | # | File · Change | Score | Time | Watch out |\n|---|---|---|---|---|---|\n| 1 | 1260 | `src/cart/sync.ts` · Apply updates one at a time | 4.0 | 12 ms | A slow update now holds up the ones behind it |\n| 2 | 1265 | `src/cart/retry.ts` · Back off between retries | 4.0 | 30 s | Retries past 30s are dropped |\n| 3 | 1259 | `src/cart/sync.test.ts` · Two tabs in order | 3.9 | 8 ms | — |\n\n- Updates apply in order\n- A failure stops the queue instead of being lost\n\n" +
      (agentId === "a3" ? "**🟠 Keep open:** the branch isn't pushed." : "**✅ Safe to close.** Nothing left in this thread."),
  );
  return { entries: withArrival(agentId, entries), dropped: 0 };
}

/** The leads' answers log (leadAsk.ts) as the preview has it: a few of
 *  today's answers, one passed to you, and one from yesterday. */
export function mockAnswersLog(now: Date): string {
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3600_000).toISOString().replace(/\.\d+Z$/, "Z");
  const today = Math.min(now.getHours() + now.getMinutes() / 60, 6) / 4;
  return [
    `${at(26)} Lead shop "Fix login" Q: which auth library? A: next-auth, per CLAUDE.md src: CLAUDE.md`,
    `${at(today * 3)} Lead shop "Add facets" Q: where do search facets live? A: src/search/facets.ts src: README.md`,
    `${at(today * 2)} Lead "Docs pass" Q: how does api deploy? A: fly deploy from main, by CI src: ~/code/api/README.md`,
    `${at(today)} Lead shop "Add facets" Q: size facet first or color? A: ASK_USER: Should the size facet or the color facet ship first? src: ASK_USER`,
  ].join("\n");
}
