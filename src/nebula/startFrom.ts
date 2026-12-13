// Where new work starts (S89): a project's base, and New task's From list.
// A project's card may name the branch its new worktrees start from; New
// task, Dispatch and leads all take it, else the one base in Settings, else
// origin's default (which nebula picks itself when it's given none). New
// task's From can also start from any branch on origin, stack on an agent's
// unmerged branch (cut from its local tip, so commits it hasn't pushed come
// too), or put the thread on an open pull request's own branch, through
// nebula's CreatePrAgent, which fetches a fork's as `pull/N/head`. Pure, so
// it's tested under plain Node.

/** Where a project's base came from. */
export type BaseFrom = "project" | "settings" | "origin";

/** The base new work in a project starts from: the ref to give nebula's
 *  CreateWorktree (null: origin's default, nebula's own pick). */
export interface WorkBase {
  ref: string | null;
  from: BaseFrom;
}

/** The project's base (its card's "Start new work from"), else the global
 *  `worktree_base_branch` setting, else origin's default. */
export function workBase(card: { startFrom?: string } | null | undefined, global: unknown): WorkBase {
  const own = typeof card?.startFrom === "string" ? card.startFrom.trim() : "";
  if (own) return { ref: own, from: "project" };
  const set = typeof global === "string" ? global.trim() : "";
  if (set) return { ref: set, from: "settings" };
  return { ref: null, from: "origin" };
}

/** An open pull request, as start_points.rs's `gh_open_prs` gives it. */
export interface OpenPr {
  number: number;
  title: string;
  url: string;
  /** Its head branch's name in the repo it comes from (`headRefName`). */
  head: string;
  /** From a fork: its branch isn't on origin. */
  fork: boolean;
  /** The head repo's owner, for a fork's branch name here. */
  owner: string;
  isDraft: boolean;
}

/** The branch a pull request's thread runs on, named as nebula's
 *  CreatePrAgent wants it: the head branch itself, or for a fork
 *  `<owner>/<head>`, so a contributor's `main` is never ours. */
export const prBranch = (pr: Pick<OpenPr, "head" | "fork" | "owner">): string => (pr.fork && pr.owner ? `${pr.owner}/${pr.head}` : pr.head);

/** One of the project's worktrees with its open threads' names. */
export interface AgentBranch {
  branch: string;
  threads: string[];
}

export type FromOption =
  | { kind: "base"; key: string; label: string; hint: string; base: string | null }
  | { kind: "branch"; key: string; label: string; hint: string; base: string }
  | { kind: "agent"; key: string; label: string; hint: string; base: string; branch: string }
  | { kind: "pr"; key: string; label: string; hint: string; pr: OpenPr };

const BASE_HINT: Record<BaseFrom, string> = {
  project: "this project's base",
  settings: "the base in Settings",
  origin: "origin's default branch",
};

/** The project's base as the From list's first row. */
export function baseOption(base: WorkBase, originDefault: string | null): FromOption & { kind: "base" } {
  return { kind: "base", key: "base", label: base.ref ?? originDefault ?? "origin's default branch", hint: BASE_HINT[base.from], base: base.ref };
}

/** New task's From list, in order: the project's base, origin's branches
 *  (the base's own left out), the project's agent branches with their
 *  threads' names, then open pull requests. `query` keeps the rows whose
 *  label or hint has every word in it. Pull requests are left out when
 *  `prs` is null (a fan-out cuts several new branches; a PR has one). */
export function fromOptions(input: {
  base: WorkBase;
  originDefault: string | null;
  originBranches: string[];
  agentBranches: AgentBranch[];
  prs: OpenPr[] | null;
  query?: string;
}): FromOption[] {
  const first = baseOption(input.base, input.originDefault);
  const out: FromOption[] = [first];
  const seen = new Set([first.label]);
  for (const name of input.originBranches) {
    if (!name || name === "HEAD" || seen.has(name)) continue;
    seen.add(name);
    out.push({ kind: "branch", key: `branch:${name}`, label: name, hint: "on origin", base: name });
  }
  for (const a of input.agentBranches) {
    out.push({
      kind: "agent",
      key: `agent:${a.branch}`,
      label: a.branch,
      hint: a.threads.length ? `stack on ${a.threads.join(", ")}` : "stack on this branch",
      // Its local tip: `origin/<branch>` (what nebula reads a bare name as)
      // lacks whatever the agent hasn't pushed.
      base: `refs/heads/${a.branch}`,
      branch: a.branch,
    });
  }
  for (const pr of input.prs ?? []) {
    out.push({ kind: "pr", key: `pr:${pr.number}`, label: `#${pr.number} ${pr.title}`, hint: `${prBranch(pr)}${pr.isDraft ? " · draft" : ""}`, pr });
  }
  const words = (input.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return out;
  return out.filter((o) => {
    const text = `${o.label} ${o.hint}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** What starting from `from` asks nebula for: a new worktree on `branch`
 *  cut from a base (and, stacked, the branch it's on top of), or a thread
 *  on a pull request's own branch. */
export type StartPlan =
  | { via: "worktree"; branch: string; base: string | null; onTopOf?: string }
  | { via: "pr"; head: string; url: string };

export function startPlan(from: FromOption, branch: string): StartPlan {
  if (from.kind === "pr") return { via: "pr", head: prBranch(from.pr), url: from.pr.url };
  if (from.kind === "agent") return { via: "worktree", branch, base: from.base, onTopOf: from.branch };
  return { via: "worktree", branch, base: from.base };
}
