// One piece of work, one item (S161): which threads belong together. A
// branch's work is a builder and whoever reviewed it, each a thread of its
// own; every list shows them as one row, titled by the builder. This file is
// the one rule for that, for the desktop and the phone. A reviewer is known by
// what it was asked to do, who started it and the branch or pull request it
// shares; its title is only gone by when nothing else is known. A second
// worker on the branch is work of its own and keeps its own row. The threads
// themselves are never changed. workStage.ts says where an item stands. Pure,
// so its tests run under Node.
import { ulidMs } from "./codexSession.ts";
import { startedAt as firstPrompt } from "./rowLine.ts";
import type { AgentStatus } from "./types.ts";

/** A thread as an item is told of. */
export interface ItemThread {
  id: string;
  worktree_id: string;
  status: AgentStatus;
  unseen: boolean;
  archived: boolean;
  status_changed_at: number;
}

/** A thread as the rule reads it. */
export interface WorkThread extends ItemThread {
  name: string;
  recent_prompts: { text: string; submitted_at: number }[];
}

export interface WorkFacts {
  worktrees: Record<string, { id: string; project_id: string; is_main: boolean } | undefined>;
  /** The number of the pull request on a worktree's branch. */
  prOf: (worktreeId: string) => number | null;
  /** The thread that started one, when a thread did (lineage.ts). */
  startedBy?: (id: string) => string | null;
  /** The project a branch is listed under, when it isn't its own. */
  listedAs?: (projectId: string) => string;
}

/** The threads of one piece of work: the builder's (none left, for a
 *  reviewer on its own) and its reviewers', the first started first. */
export interface WorkGroup {
  key: string;
  worktree: string;
  builder: string | null;
  reviewers: string[];
}

// ---- what a thread was asked ----

const PASTED = /<\/?pasted_content\b[^>]*>/g;
const plain = (text: string) => text.replace(PASTED, " ").replace(/\s+/g, " ").trim();

const KIND = "(?:fresh|final|second|third|new|independent|code|quick|careful|full|adversarial|break-in|read-only|another|one more|last)";
/** What a review is of: a pull request, or the work on a branch. "Review the
 *  onboarding flow" and "Review queue: build it" ask for work. */
const OF_WORK = "[:.]?[^.:;\\n]{0,80}?(?:#\\d|\\bPRs?\\b|\\bpull requests?\\b|\\bdiffs?\\b|\\bbranch\\b|\\bcommits?\\b|\\bpatch\\b|\\bchanges?\\b|\\bwork\\b)(?! ?(?:page|view|viewer|picker|panel|list|tab|menu|button|screen|dialog|bar|row|card|queue|flow)s?\\b)";
/** "Review PR #12 …", "Please do a fresh review of the diff", "Re-review …". */
const ASKS_REVIEW = new RegExp(`^(?:(?:please|now|can you|could you|then|also)[, ]+)*(?:(?:do|give|run|start) )?(?:(?:a|an|the|it|this) )?(?:${KIND}[, ]+)*(?:re-?)?review\\b${OF_WORK}`, "i");
/** "You are the reviewer for PR #12". */
const IS_REVIEWER = new RegExp(`^(?:you are|you['’]re|act as|as) (?:a|an|the|another)? ?(?:${KIND}[, ]+)*reviewer\\b`, "i");
/** Going through what a review said is the builder's job, not a review. */
const ANSWERS_REVIEW = /^[^.:]{0,40}\breview (?:the |these |those |my |its |all |open |every )*(?:comments?|feedback|threads?|findings|notes)\b/i;
/** So is a review with work to do after it, in the same breath. */
const THEN_WORKS = /^[^.:;\n]*\b(?:and|then) (?:then )?(?:fix|implement|build|add|change|address|update|improve|push|commit|finish)\b(?! (?:(?:nothing|no)\b|(?:a |your |the )?(?:comments?|verdict|review)\b))/i;

/** Whether a prompt asks for a review of someone's work. When it could as
 *  well be work, it isn't one: a row too many hides nothing. */
export function asksReview(prompt: string): boolean {
  const text = plain(prompt.replace(/https?:\/\/\S+\/pull\/(\d+)\S*/g, " #$1 ").replace(/https?:\/\/\S+/g, " ")).replace(/\( *\)?/g, " ").replace(/\s+/g, " ");
  return (ASKS_REVIEW.test(text) || IS_REVIEWER.test(text)) && !ANSWERS_REVIEW.test(text) && !THEN_WORKS.test(text);
}

/** The pull request a review prompt is about: the first one it names. */
export function prAsked(prompt: string): number | null {
  const m = /(?:#|\/pull\/|\bPR )(\d{1,6})\b/i.exec(plain(prompt));
  return m ? Number(m[1]) : null;
}

const REVIEW_TITLE = /^(?:fresh |final |second |code )*(?:re-?)?review(?:er|ing)?\b/i;
/** "Review PR #12", "Review Low Stock PR", "Reviewer": not "Review Panel". */
const REVIEW_OF_PR = /^(?:fresh |final |second |code )*(?:re-?)?review(?:er|ing)?(?:$|.*(?:#\d|\bPR\b|\bpull request\b))/i;

/** nebula keeps this many of a thread's prompts, the newest. */
const PROMPTS_KEPT = 10;
/** What a thread was first asked; null when nebula no longer has it. */
const brief = (t: WorkThread) => (t.recent_prompts.length < PROMPTS_KEPT ? (t.recent_prompts[0]?.text ?? null) : null);

/** When a thread started: from its id, else its first prompt; null when
 *  neither says. */
const startedAt = (t: Pick<WorkThread, "id" | "recent_prompts">) => ulidMs(t.id) ?? firstPrompt(t.recent_prompts);

/** Started after `b`, or not known to have been before it. */
export function after(t: Pick<WorkThread, "id" | "recent_prompts">, b: Pick<WorkThread, "id" | "recent_prompts">): boolean {
  const at = startedAt(t);
  const from = startedAt(b);
  return at === null || from === null || at >= from;
}

/** Whether a thread was started to review: by what it was asked. With no
 *  prompt to read, by its title, and then only when another thread started
 *  it, or it names a pull request and there's one there to review. */
function reviews(t: WorkThread, f: WorkFacts): boolean {
  const asked = brief(t);
  if (asked !== null) return asksReview(asked);
  const name = t.name.trim();
  return f.startedBy?.(t.id) && !t.recent_prompts.length ? REVIEW_TITLE.test(name) : REVIEW_OF_PR.test(name) && (!!f.startedBy?.(t.id) || f.prOf(t.worktree_id) !== null);
}

/** A message another thread, a lead or the app sent, not you: "[question from
 *  session …", "[observatory] …". The words alone: a lead's nudge has none
 *  such, and its machine knows better (origins.rs). */
const SENT_BY_AGENT = /^(?:\[(?:question from session|observatory|nebula)\b|Automatic check-in from Observatory|Your lead answers: |You have \d+ messages? from the agents you work with)/i;
/** One whose answer goes back to who sent it: another thread's question, or
 *  the app's check-in. */
const ASKED_BY_AGENT = /^(?:\[question from session\b|Automatic check-in from Observatory)/i;

/** Whether you wrote to a thread after what it was started with, as far as
 *  the words tell. nebula keeps the last few prompts: with the first gone,
 *  all of them are later ones. */
export const wroteTo = (t: WorkThread): boolean =>
  t.recent_prompts.slice(t.recent_prompts.length < PROMPTS_KEPT ? 1 : 0).some((p) => !SENT_BY_AGENT.test(plain(p.text)));

/** Whether another agent or the app told a thread something after `at`, as a
 *  lead is told of a failure. A question or a check-in tells it nothing. */
export const toldSince = (t: WorkThread, at: number): boolean =>
  t.recent_prompts.some((p) => p.submitted_at > at && SENT_BY_AGENT.test(plain(p.text)) && !ASKED_BY_AGENT.test(plain(p.text)));

/** Whether a thread was started to review, by its words alone. */
export const isReview = (t: WorkThread): boolean => {
  const asked = brief(t);
  return asked !== null ? asksReview(asked) : REVIEW_OF_PR.test(t.name.trim());
};

/** Its status and its first prompt can land a moment apart. */
const PROMPT_MS = 5_000;
/** Whether all a thread was sent since its turn began (`at`) was asked by
 *  another agent, whose answer that turn is. */
export function onlyAnswers(t: WorkThread, at: number): boolean {
  const sent = t.recent_prompts.filter((p) => p.submitted_at >= at - PROMPT_MS);
  return sent.length > 0 && sent.every((p) => ASKED_BY_AGENT.test(plain(p.text)));
}

// ---- the rule ----

/** Every thread's group, by thread id. A thread on a main checkout, or one
 *  with no reviewer, is a group of its own. */
export function workGroups(threads: readonly WorkThread[], f: WorkFacts): Map<string, WorkGroup> {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const reviewers = new Map(threads.filter((t) => reviews(t, f)).map((t) => [t.id, t]));
  const workers = new Map<string, WorkThread[]>();
  for (const t of threads) {
    if (reviewers.has(t.id) || !f.worktrees[t.worktree_id] || f.worktrees[t.worktree_id]!.is_main) continue;
    const list = workers.get(t.worktree_id);
    if (list) list.push(t);
    else workers.set(t.worktree_id, [t]);
  }
  for (const list of workers.values()) list.sort((a, b) => (startedAt(a) ?? 0) - (startedAt(b) ?? 0) || a.id.localeCompare(b.id));
  const project = (wt: string) => {
    const id = f.worktrees[wt]?.project_id;
    return id === undefined ? null : (f.listedAs?.(id) ?? id);
  };
  const byPr = new Map<string, string>();
  for (const wt of workers.keys()) {
    const n = f.prOf(wt);
    if (n !== null && !byPr.has(`${project(wt)}#${n}`)) byPr.set(`${project(wt)}#${n}`, wt);
  }

  /** The builder a reviewer was started by, through any reviewers between. */
  const starter = (t: WorkThread): WorkThread | null => {
    const seen = new Set<string>();
    for (let by = f.startedBy?.(t.id) ?? null; by && !seen.has(by); by = f.startedBy?.(by) ?? null) {
      seen.add(by);
      if (reviewers.has(by)) continue;
      const w = byId.get(by);
      return w && workers.get(w.worktree_id)?.includes(w) ? w : null;
    }
    return null;
  };
  /** The worktree whose work a reviewer reviews: the pull request it was
   *  asked about, else its builder's branch, else the branch it's on. One
   *  that has been asked about several belongs to none of them. */
  const treeOf = (t: WorkThread, by: WorkThread | null): string | null => {
    const asked = [...new Set(t.recent_prompts.filter((p) => asksReview(p.text)).map((p) => prAsked(p.text)))].filter((n) => n !== null);
    if (asked.length > 1) return null;
    const there = asked.length ? byPr.get(`${project(t.worktree_id)}#${asked[0]}`) : undefined;
    if (there) return there;
    if (by) return by.worktree_id;
    const here = f.worktrees[t.worktree_id];
    if (!here || here.is_main) return null;
    // Its branch's pull request is another one: it isn't about this branch.
    const own = f.prOf(t.worktree_id);
    return asked.length && own !== null && own !== asked[0] ? null : t.worktree_id;
  };

  const groups = new Map<string, WorkGroup>();
  const own = (t: WorkThread, builder: boolean): WorkGroup => ({ key: t.id, worktree: t.worktree_id, builder: builder ? t.id : null, reviewers: builder ? [] : [t.id] });
  for (const t of threads) if (!reviewers.has(t.id)) groups.set(t.id, own(t, true));
  const inOrder = [...reviewers.values()].sort((a, b) => (startedAt(a) ?? 0) - (startedAt(b) ?? 0) || a.id.localeCompare(b.id));
  /** Reviewers with no builder left, together by the branch they reviewed. */
  const alone = new Map<string, WorkGroup>();
  for (const t of inOrder) {
    const by = starter(t);
    const tree = treeOf(t, by);
    // Its own builder, else the last one on that branch before it.
    const b = !tree ? null : by?.worktree_id === tree ? by : ((workers.get(tree) ?? []).filter((w) => after(t, w)).at(-1) ?? null);
    let g = b ? groups.get(b.id)! : tree ? alone.get(tree) : undefined;
    if (g) g.reviewers.push(t.id);
    else {
      g = own(t, false);
      if (tree) alone.set(tree, g);
    }
    groups.set(t.id, g);
  }
  return groups;
}

// ---- what an item asks of you ----

/** What a thread wants of you: an answer; it stopped with an error you
 *  haven't seen; its last reply leaves something to you; a turn not read. */
export type Ask = "waiting" | "failed" | "asks" | "unread";

export interface AskFacts {
  /** Its last reply waits on you to decide something (decisions.ts). */
  asks?: (id: string) => boolean;
  /** Its last reply said to keep it open (🟠, 🔴): something's left to do. */
  open?: (id: string) => boolean;
  /** Its last reply said it's safe to close (✅): nothing in it for you. */
  settled?: (id: string) => boolean;
  /** Its news went to the thread that started it (toParent.ts). */
  given?: (id: string) => boolean;
}

/** What a thread asks, by the app's facts. `reviews` is the builder whose
 *  work it reviews, null for one with none left, unset for a builder. A
 *  review that ended saying something's left, and that you haven't read, asks
 *  it of you, until the builder is at work again since. One whose
 *  news went to another agent (`given`, toParent.ts) asks nothing. */
export function askOf(t: ItemThread, f: AskFacts = {}, reviews?: ItemThread | null, given = false): Ask | null {
  if (t.archived) return null;
  if (t.status === "needs_feedback") return "waiting";
  if (given) return null;
  if (t.status === "terminated" && t.unseen) return "failed";
  if (t.status !== "finished") return null;
  if (f.asks?.(t.id)) return "asks";
  if (!t.unseen) return null;
  const taken = reviews?.status === "running" && reviews.status_changed_at >= t.status_changed_at;
  return reviews !== undefined && !taken && f.open?.(t.id) ? "asks" : "unread";
}

/** An item as one list shows it: only the threads in that list. */
export interface WorkItem<T extends ItemThread = WorkThread> {
  key: string;
  group: WorkGroup;
  /** The thread it's titled by: the builder, else its latest reviewer. */
  lead: T;
  builder: T | null;
  /** The first started first. */
  reviewers: T[];
  /** The builder, then the reviewers. */
  threads: T[];
  /** What needs you, the most urgent first, each with the thread it's from. */
  asks: { thread: T; ask: Ask }[];
  /** The thread the row's status and the counts go by. */
  speaks: T;
  /** The thread a click opens: the one that asked, else its title's, else
   *  (that one read) a review you haven't. */
  opens: T;
}

const ASK_ORDER: Ask[] = ["waiting", "failed", "asks", "unread"];
/** Whose status the one row shows: waiting on you or failed first, then at
 *  work, then a reply that asks something, cut off, unread, at rest. */
const LOUD: Record<Ask, number> = { waiting: 0, failed: 1, asks: 3, unread: 5 };
function loudness(t: ItemThread, ask: Ask | null): number {
  if (ask) return LOUD[ask];
  return t.status === "running" ? 2 : t.status === "disconnected" ? 4 : 6;
}

/** `list` as items, each where its first thread stood. */
export function itemsOf<T extends ItemThread>(list: readonly T[], groups: ReadonlyMap<string, WorkGroup>, f: AskFacts = {}): WorkItem<T>[] {
  const by = new Map<string, { group: WorkGroup; threads: T[] }>();
  for (const t of list) {
    const group = groups.get(t.id) ?? { key: t.id, worktree: t.worktree_id, builder: t.id, reviewers: [] };
    const got = by.get(group.key);
    if (got) got.threads.push(t);
    else by.set(group.key, { group, threads: [t] });
  }
  return [...by.values()].map(({ group, threads: here }) => {
    const find = (id: string) => here.find((t) => t.id === id);
    const builder = (group.builder && find(group.builder)) || null;
    const reviewers = group.reviewers.map(find).filter((t): t is T => !!t);
    const threads = builder ? [builder, ...reviewers] : reviewers;
    const lead = builder ?? reviewers[reviewers.length - 1];
    const heard = threads.map((thread) => ({ thread, ask: askOf(thread, f, group.reviewers.includes(thread.id) ? builder : undefined, f.given?.(thread.id)) }));
    const asks = heard.filter((h): h is { thread: T; ask: Ask } => h.ask !== null).sort((a, b) => ASK_ORDER.indexOf(a.ask) - ASK_ORDER.indexOf(b.ask));
    let speaks = lead;
    let best = loudness(lead, heard.find((h) => h.thread === lead)!.ask);
    for (const h of heard) {
      const n = loudness(h.thread, h.ask);
      if (n < best) [speaks, best] = [h.thread, n];
    }
    // What asked, else the work; or, with that read, a review that wasn't,
    // unless it left nothing for you (then opening the work reads it).
    const asked = asks.find((a) => a.ask !== "unread") ?? (lead.unseen || lead.status === "running" ? undefined : asks.filter((a) => !f.settled?.(a.thread.id)).at(-1));
    return { key: group.key, group, lead, builder, reviewers, threads, asks, speaks, opens: asked?.thread ?? lead };
  });
}

/** The item a branch's pull request is about: the one that was reviewed (the
 *  last, when several were), else the first worker there. */
export function primaryOf(worktreeId: string, groups: Iterable<WorkGroup>): WorkGroup | null {
  const here = [...new Set(groups)].filter((g) => g.worktree === worktreeId);
  return here.filter((g) => g.reviewers.length).at(-1) ?? here[0] ?? null;
}

/** One thread per item, the one its status goes by: what counts are of, and
 *  what draws a dot per piece of work. */
export const speakers = <T extends ItemThread>(list: readonly T[], groups: ReadonlyMap<string, WorkGroup>, f: AskFacts = {}): T[] => itemsOf(list, groups, f).map((i) => i.speaks);

/** An item as one thread, for a list that draws threads: the builder's name,
 *  the status that speaks for it, and the thread a click opens. */
export const asOne = <T extends WorkThread>(i: WorkItem<T>): T =>
  i.threads.length < 2 ? i.lead : { ...i.speaks, id: i.opens.id, worktree_id: i.opens.worktree_id, name: i.lead.name, unseen: i.threads.some((t) => t.unseen) };
