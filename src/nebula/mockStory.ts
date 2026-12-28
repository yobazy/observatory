// The browser preview's story, for the README's film (scripts/demo) and the
// release cover (scripts/screenshots.mjs): a thread stops with a question, you answer it, it goes
// back to work, its PR's checks pass and you merge it. On with
// `localStorage["mock.scene"]="story"`; the recorder starts the question with
// a "story:ask" event, so it isn't asked before the recording is ready.
// "story-decisions" has two finished threads ask something too, for the
// Decisions page's picture. In "story-film" those two are still working, and
// "story:ask" with a thread's id as its detail has that one stop.
// Nothing here runs in the app.
import { getState, setState } from "./store";
import type { Agent, AgentStatus, Project, SessionRef, Worktree } from "./types";
import type { Entry, TStep, Transcript } from "./transcript";
import type { GitStatus } from "./git";
import { reloadBatches } from "./batch";
import { draftCard, saveCard } from "./cards";
import { film, filmAsks, filmFirst, filmHead, filmHealth, filmName, filmPr, filmRead, filmSent } from "./mockFilm";

const HOME = "/Users/dev/code";
const THREAD = "story";
const TREE = "wstory";
const ROOT = `${HOME}/storefront-worktrees/cart-retries`;
const min = 60_000;
const t0 = Date.now();

const scene = (): string | null => (typeof localStorage === "undefined" ? null : localStorage.getItem("mock.scene"));
export const storyOn = (): boolean => scene()?.startsWith("story") ?? false;
const filming = scene() === "story-film";
/** The film's threads that have stopped with a question. */
const stopped = new Set<string>();

/** When each part shows, in ms after your answer. Quicker than the Read
 *  view's 2.5s poll, which shows a few at a time: nobody wants to watch it. */
const AT = { read: 300, edit: 1_500, test: 2_800, push: 4_000, done: 5_200, checks: 8_800 };

let asked = false;
let answer: { pick: number; at: number } | null = null;
const since = () => (answer ? Date.now() - answer.at : -1);

const QUESTION = "How should a failed cart sync retry?";
const CHOICES = [
  ["Back off, then stop after 5 tries (Recommended)", "Waits 1, 2, 4, 8 and 16 seconds, then says the cart isn't saved."],
  ["Keep retrying until it works", "Never gives up, but the shopper isn't told it's failing."],
  ["Don't retry", "Says the cart isn't saved after the first timeout."],
];

const rule = "─".repeat(72);
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[38;5;244m${s}\x1b[0m`;

/** The thread's terminal, with the question drawn as Claude Code draws it. */
function screen(): string {
  const top = [
    `${dim(">")} cart sync drops items when the API times out. make it retry, and open a PR`,
    "",
    `\x1b[38;5;215m●\x1b[0m A timeout throws out of flush(), and the pending items go with it.`,
    "",
  ];
  const ask = [
    rule,
    " ☐ Retries",
    "",
    bold(QUESTION),
    "",
    ...CHOICES.flatMap(([label, note], i) => [`${i ? " " : "\x1b[38;5;111m❯"} ${i + 1}. ${label}\x1b[0m`, `     ${dim(note)}`]),
    "  4. Type something.",
    rule,
    "  5. Chat about this",
    "",
    dim("Enter to select · ↑/↓ to navigate · Esc to cancel"),
  ];
  const work = [`\x1b[38;5;215m✻ Working…\x1b[0m ${dim("(esc to interrupt)")}`];
  const done = [`\x1b[38;5;215m●\x1b[0m Opened #131: Retry failed cart syncs`, "", `${dim(">")} `];
  const asking = asked && !answer;
  return [...top, ...(asking ? ask : since() >= AT.done ? done : work), ""].join("\r\n");
}

const PROJECTS: Project[] = ["storefront", "marketing-site", "admin-dashboard", "mobile-app"].map((name, i) => ({
  id: `p${i}`,
  name,
  repo_path: `${HOME}/${name}`,
  sort_order: i,
}));

const tree = (id: string, project_id: string, path: string, branch: string, sort_order: number): Worktree => ({
  id,
  project_id,
  path: `${HOME}/${path}`,
  branch,
  is_main: branch === "main",
  sort_order,
});

const TREES: Worktree[] = [
  tree("s0", "p0", "storefront", "main", 0),
  tree(TREE, "p0", "storefront-worktrees/cart-retries", "cart-retries", 1),
  tree("s2", "p0", "storefront-worktrees/invoice-webhooks", "invoice-webhooks", 2),
  tree("s3", "p1", "marketing-site", "main", 0),
  tree("s4", "p2", "admin-dashboard", "main", 0),
  tree("s5", "p3", "mobile-app", "main", 0),
];

function thread(id: string, worktree_id: string, name: string, status: AgentStatus, ago: number, prompt: string, extra: Partial<Agent> = {}): Agent {
  return {
    id,
    worktree_id,
    name,
    status,
    archived: false,
    archived_at: 0,
    unseen: false,
    status_changed_at: t0 - ago * min,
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
    recent_prompts: [{ text: prompt, submitted_at: t0 - ago * min }],
    ...extra,
  };
}

// a1, a4 and a7 have a latest turn in mock.ts, for their hover cards.
const THREADS: Agent[] = [
  thread("a1", "s0", "Search Synonyms", "running", 2, "why does search ignore synonyms like tee and t-shirt?"),
  thread(THREAD, TREE, "Cart Sync Retries", "running", 6, "cart sync drops items when the API times out. make it retry, and open a PR"),
  thread("a4", "s2", "Invoice Webhooks", "running", 4, "handle invoice.paid webhooks idempotently", { kind: "codex", model: "gpt-5.5" }),
  thread("a7", "s3", "Lighthouse Fixes", filming ? "running" : "finished", filming ? 11 : 60 * 5, "get lighthouse perf above 95"),
  thread("menu", "s4", "Orders Command Menu", filming ? "running" : "finished", filming ? 8 : 60 * 3, "add a cmd+k menu for orders"),
];

/** The film's scene, when it's about a thread of its own (mockFilm.ts). */
const shown = filming ? film(tree, thread) : null;
if (shown) {
  const gone = <T extends { id: string }>(x: T) => !shown.instead.includes(x.id);
  TREES.splice(0, TREES.length, ...TREES.filter(gone), ...shown.trees);
  THREADS.splice(0, THREADS.length, ...shown.threads, ...THREADS.filter(gone));
}

const DIFF = `- await this.send(update);
+ for (const wait of [1, 2, 4, 8, 16]) {
+   if (await this.trySend(update)) return;
+   await sleep(wait * 1000);
+ }
+ this.emit("not-saved", update);`;

const TEST = `+ test("keeps the items when the API times out", async () => {
+   api.timeOut(5);
+   await cart.flush();
+   expect(cart.items).toEqual(["tee", "mug"]);
+ });`;

const REPLY = `**Failed cart syncs now retry five times, then tell the shopper.**

✅ Tests pass · ✅ Pushed · ✅ Opened #131

It waits 1, 2, 4, 8 and 16 seconds between tries. If the last one fails, the items stay in the cart and the page says it isn't saved.`;

/** What the finished threads ask, in the "story-decisions" scene; the film has a Codex one ask too. */
const ASKS: Record<string, string> = {
  a4: `**Each invoice.paid event is handled once now.**

✅ Tests pass · ✅ Pushed

**Needs you**
1. How long should it remember an event?  A 30 days: as long as Stripe can resend it · B Always: the table keeps growing

I'd pick **1A**.`,
  a7: `**Lighthouse scores the home page 97, up from 81.**

✅ Build passes · 🟠 Not committed

**Needs you**
1. Commit and push this?  A Commit & push: CI runs on it · B Leave it: the changes stay here for you to look over
2. The hero video still costs 900 ms. What should happen to it?  A Load it after the page: a still shows first · B Keep it as it is: the score stays at 97

I'd pick **1A, 2A**.`,
  menu: `**⌘K now finds an order by number, name or email.**

✅ Tests pass · ✅ Pushed

**Needs you**
1. Should it search archived orders too?  A Yes: results take about 200 ms longer · B No: only open orders show

I'd pick **1B**.`,
};

/** What they say in the film while they're still at it. */
const WORKING: Record<string, string> = {
  a4: "Stripe can send the same event twice, so I'll record each event id before handling it.",
  a7: "The images are fetched again on every visit. I'll let the browser cache them for a year.",
  menu: "I'll cache the last 50 orders, so the menu opens at once.",
};

/** The other threads' conversations: what was asked, and how far it's got. */
function other(id: string): Transcript | null {
  const a = THREADS.find((t) => t.id === id);
  if (!a) return null;
  const root = TREES.find((w) => w.id === a.worktree_id)!.path;
  const at = Math.floor(a.status_changed_at / 1000);
  const entry = (n: number, kind: Entry["kind"], text: string, steps: TStep[] = []): Entry => ({ n, kind, text, at: at + n * 10, steps });
  const step = (tool: string, target: string, ok: boolean | null = true): TStep => ({ tool, target, ok });
  const asked = a.recent_prompts[0].text;
  const said: Record<string, Entry[]> = {
    a1: [
      entry(1, "claude", "I'll check how the index is built, then what a search for \"tee\" matches."),
      entry(2, "steps", "", [step("Grep", "synonym"), step("Read", `${root}/src/search/analyzer.ts`), step("Read", `${root}/src/search/index.ts`)]),
      entry(3, "claude", "The synonym filter is there, but it's dropped whenever the index is rebuilt. I'm putting it back and adding a test that rebuilds first."),
      entry(4, "steps", "", [step("Edit", `${root}/src/search/analyzer.ts`), step("Bash", "npm test -- search", null)]),
    ],
    a4: [
      entry(1, "claude", "Stripe can send the same event twice, so I'll record each event id before handling it."),
      entry(2, "steps", "", [step("Edit", `${root}/src/webhooks/seen.ts`), step("Bash", "npm test -- webhooks", null)]),
    ],
  };
  if (stopped.has(id)) delete said[id];
  if (filming && (filmAsks(id) ?? ASKS[id]) && !stopped.has(id)) said[id] = [entry(1, "claude", WORKING[id] ?? filmFirst(asked) ?? ""), entry(2, "steps", "", [step("Bash", "npm test", null)])];
  // The film has time for one question from each, and a new one on the phone.
  const asks = filmAsks(id) ?? (filming ? ASKS[id]?.replace(/\n2\. .*/, "").replace("1A, 2A", "1A") : ASKS[id]);
  const done = ((scene() === "story-decisions" || filming) && asks) || "Done, and the tests pass.";
  return { entries: [entry(0, "you", asked), ...(said[id] ?? [entry(1, "claude", done)])], dropped: 0 };
}

/** The first thing a thread started in the preview says. */
export const storyFirst = (prompt: string): string => (filming && filmFirst(prompt)) || "I'll read the code around this first.";

/** One of the story's projects, for the usage page's sample costs. */
export const storyPath = (i: number) => (storyOn() ? PROJECTS[i % PROJECTS.length].repo_path : null);

/** What the thread's log holds now. */
export function storyRead(id: string): Transcript | null {
  if (!storyOn()) return null;
  const played = filmRead(getState().agents[id], Date.now());
  if (played) return played;
  if (id !== THREAD) return other(id);
  const entries: Entry[] = [];
  const add = (kind: Entry["kind"], text: string, at: number, steps: TStep[] = []) =>
    entries.push({ n: entries.length, kind, text, at: Math.floor(at / 1000), steps });
  const began = t0 - 6 * min;
  const did = (tool: string, target: string, more: Partial<TStep> = {}): TStep => ({ tool, target, ok: true, ...more });
  add("you", "Cart sync drops items when the API times out. Make it retry, and open a PR.", began);
  add("claude", "I'll find where the sync gives up first.", began + 4_000);
  add("steps", "", began + 8_000, [did("Read", `${ROOT}/src/cart/sync.ts`), did("Read", `${ROOT}/src/cart/sync.test.ts`), did("Bash", "npm test -- cart")]);
  if (!asked) return { entries, dropped: 0 };
  add("claude", "A timeout throws out of `flush()`, and the pending items go with it. Retrying fixes that, but when it should stop is your call.", t0 - min);
  if (!answer) return { entries, dropped: 0 };
  const ms = since();
  const from = answer.at;
  const step = (tool: string, target: string, start: number, end: number, more: Partial<TStep> = {}): TStep[] =>
    ms < start ? [] : [{ tool, target, ok: ms >= end ? true : null, startMs: from + start, ...(ms >= end ? { endMs: from + end } : {}), ...more }];
  const steps = [
    ...step("Edit", `${ROOT}/src/cart/sync.ts`, AT.read, AT.edit, { detail: DIFF }),
    ...step("Edit", `${ROOT}/src/cart/sync.test.ts`, AT.edit, AT.test, { detail: TEST }),
    ...step("Bash", "npm test -- cart", AT.test, AT.push),
    ...step("Bash", "git push -u origin cart-retries && gh pr create --fill", AT.push, AT.done),
  ];
  if (steps.length) add("steps", "", from + AT.read, steps);
  if (ms >= AT.done) add("claude", REPLY, from + AT.done);
  return { entries, dropped: 0, ...(ms >= AT.done ? { turnEndedAt: from + AT.done } : {}) };
}

/** Its pull request, as gh would describe it: checks running, then green. */
export function storyPr(worktreeId: string) {
  const played = storyOn() && filmPr(worktreeId);
  if (played) return played;
  if (!storyOn() || worktreeId !== TREE || since() < AT.done) return null;
  const check = (name: string) =>
    since() < AT.checks ? { name, status: "IN_PROGRESS" } : { name, status: "COMPLETED", conclusion: "SUCCESS" };
  return {
    kind: "found" as const,
    pr: {
      url: "https://github.com/acme/storefront/pull/131",
      number: 131,
      title: "Retry failed cart syncs, then tell the shopper",
      state: "OPEN",
      isDraft: false,
      mergeable: "MERGEABLE",
      reviewDecision: "",
      additions: 38,
      deletions: 4,
      headRefOid: "c4d81f2",
      statusCheckRollup: [{ name: "build", status: "COMPLETED", conclusion: "SUCCESS" }, check("test"), check("e2e")],
    },
  };
}

/** Its checkout: edits while it works, nothing left once pushed. */
export function storyGit(worktreeId: string, base: GitStatus): GitStatus | null {
  const head = storyOn() && filmHead(worktreeId);
  if (head) return { ...base, upstream: "origin/stock-badge", head, baseAhead: 1 };
  if (!storyOn() || worktreeId !== TREE) return null;
  const ms = since();
  if (ms < AT.edit) return { ...base, upstream: null };
  if (ms < AT.done) return { ...base, upstream: null, unstaged: 2, insertions: 38, deletions: 4 };
  return { ...base, upstream: "origin/cart-retries", head: "c4d81f2", baseAhead: 1 };
}

type Send = (variant: string, body: Record<string, unknown> | undefined) => unknown;
type Pty = Map<string, (chunk: { session: SessionRef; replay: boolean; seq: number; data: string }, bytes: Uint8Array) => void>;

/** Swap the demo's projects for the story's, and play its thread. */
export function withStory<S extends Send>(handlers: Pty, send: S): S {
  if (!storyOn()) return send;
  localStorage.setItem("observatory.dispatch.batches", JSON.stringify({ batches: [] }));
  reloadBatches();
  const by = <T extends { id: string }>(xs: T[]) => Object.fromEntries(xs.map((x) => [x.id, x]));
  setState((s) => ({
    projects: by(PROJECTS.map((p) => ({ ...s.projects[p.id], ...p }))),
    worktrees: by(TREES),
    agents: by(THREADS),
    selectedProject: "p0",
    selectedSession: { Agent: shown?.open ?? "a1" },
  }));
  const session: SessionRef = { Agent: THREAD };
  const draw = () => handlers.get(`a:${THREAD}`)?.({ session, replay: true, seq: 0, data: "" }, new TextEncoder().encode(`\x1b[2J\x1b[H${screen()}`));
  const move = (id: string, status: AgentStatus) =>
    setState((s) => ({ agents: { ...s.agents, [id]: { ...s.agents[id], status, unseen: status === "finished", status_changed_at: Date.now() } } }));
  const become = (status: AgentStatus) => {
    move(THREAD, status);
    draw();
  };
  const look = async () => {
    const [{ refreshGit }, { refreshPrs }] = await Promise.all([import("./git"), import("./prs")]);
    if (getState().prs[TREE]?.kind !== "found" || since() < AT.checks + 1_000) void refreshPrs([TREE]);
    void refreshGit([TREE]);
  };
  // The films' Dispatch knows what each project is.
  if (filming) for (const p of PROJECTS) saveCard(p.id, draftCard({ files: [], isGitRepo: true }));
  const health = filmHealth(Date.now());
  if (health) void import("./healthLoad").then((h) => h.hear(health));
  window.addEventListener("story:ask", (e) => {
    const id = (e as CustomEvent<string | null>).detail;
    if (id) {
      stopped.add(id);
      return move(id, "finished");
    }
    asked = true;
    become("needs_feedback");
  });
  let typed = "";
  return ((variant, body) => {
    const mine = (body?.session as { Agent?: string } | undefined)?.Agent === THREAD;
    if (mine && variant === "TailOutput") {
      const bytes = new TextEncoder().encode(screen());
      return { end_seq: bytes.length, data: bytes };
    }
    if (mine && variant === "Attach") return void setTimeout(draw, 50);
    if (mine && variant === "SendInput") {
      const pick = Number(String(body!.data).trim());
      if (asked && !answer && pick >= 1 && pick <= CHOICES.length) {
        answer = { pick, at: Date.now() };
        become("running");
        for (const ms of [AT.edit, AT.checks]) setTimeout(() => void look(), ms + 50);
        setTimeout(() => {
          become("finished");
          void look();
        }, AT.done);
      }
      return null;
    }
    const to = (body?.session as { Agent?: string } | undefined)?.Agent;
    if (shown?.turn && variant === "SendInput" && to === shown.open) {
      const said = String(body!.data).replace(/\x1b\[20[01]~/g, "").replace(/\r$/, "");
      if (said) typed += said;
      if (!String(body!.data).endsWith("\r")) return null;
      filmSent(typed);
      move(to, "running");
      for (const ms of shown.looks) setTimeout(() => void import("./prs").then((m) => m.refreshPrs(shown.trees.map((t) => t.id))), ms);
      setTimeout(() => move(to, "finished"), shown.turn);
      return null;
    }
    if (filming && variant === "SendInput" && to && stopped.has(to)) {
      if (String(body!.data).includes("\r")) move(to, "running");
      return null;
    }
    // A new thread names itself, as agents do.
    const called = filming && variant === "CreateAgent" ? filmName(String(body?.starting_prompt ?? "")) : null;
    return send(variant, called ? { ...body, name: called } : body);
  }) as S;
}
