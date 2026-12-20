// A lead's MERGE (S31), decided by what GitHub says of the PR at that moment
// and not by the app's polled copy: a PR needs no worktree here (its branch
// can be on the main checkout, only on GitHub, or on another machine), and
// checks that just passed count. Only a PR of the project's own repo, from
// a branch in it, that merges cleanly with every check passed on its latest
// commit goes in, and only at that commit. The pure part, kept free of the
// app so its tests run under plain Node; leadMergeRunner.ts wires it up and
// gh/lead.rs asks GitHub.
import { foldPr, type Checks } from "./prFold.ts";

/** A PR as GitHub has it now. */
export interface RepoPr {
  number: number;
  url: string;
  /** The project's repo, as GitHub names it: "acme/shop". */
  repo: string;
  /** Its address is in that repo. */
  ours: boolean;
  /** Its branch is in another repo, or in one that's gone. */
  fork: boolean;
  state: "open" | "draft" | "merged" | "closed";
  /** The commit its branch is at, and the one its checks below are for. */
  head: string;
  checked: string;
  /** GitHub's own word on that commit's checks: "SUCCESS" when all passed, null with none. */
  rollup: string | null;
  checks: Checks;
  failing: string[];
  /** A check did run: not every one was skipped. */
  ran: boolean;
  /** MERGEABLE, CONFLICTING or UNKNOWN. */
  mergeable: string;
  /** CLEAN, BLOCKED, BEHIND, DIRTY, UNSTABLE, UNKNOWN… */
  mergeState: string;
  queue: boolean;
  /** Labelled `hold`: the user meant to try it first. Said, not refused. */
  held: boolean;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

const labels = (pr: Obj): string[] => {
  const nodes = obj(pr.labels).nodes;
  return Array.isArray(nodes) ? nodes.map((l) => str(obj(l).name).toLowerCase()) : [];
};

/** gh/lead.rs's answer (a GraphQL `repository`), or null when the repo has
 *  no such PR. */
export function foldRepoPr(answer: unknown): RepoPr | null {
  const repository = obj(answer);
  if (!repository.pullRequest) return null;
  const pr = obj(repository.pullRequest);
  const repo = str(repository.nameWithOwner);
  const same = (name: string) => !!repo && name.toLowerCase() === repo.toLowerCase();
  const nodes = obj(pr.commits).nodes;
  const commit = obj(obj(Array.isArray(nodes) ? nodes[nodes.length - 1] : null).commit);
  const rollup = commit.statusCheckRollup ? obj(commit.statusCheckRollup) : null;
  const contexts = obj(rollup?.contexts).nodes;
  const folded = foldPr({ ...pr, statusCheckRollup: contexts });
  return {
    number: folded.number,
    url: folded.url,
    repo,
    ours: same(/^https:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/\d+$/.exec(str(pr.url))?.[1] ?? ""),
    fork: pr.isCrossRepository !== false || !same(str(obj(pr.headRepository).nameWithOwner)),
    // Anything GitHub might add to its three states isn't open.
    state: ["OPEN", "MERGED", "CLOSED"].includes(str(pr.state)) ? folded.state : "closed",
    head: str(pr.headRefOid),
    checked: str(commit.oid),
    rollup: rollup ? str(rollup.state) : null,
    checks: folded.checks,
    failing: folded.failing,
    ran: Array.isArray(contexts) && contexts.some((c) => [obj(c).conclusion, obj(c).state].includes("SUCCESS")),
    mergeable: str(pr.mergeable),
    mergeState: str(pr.mergeStateStatus),
    queue: pr.isMergeQueueEnabled !== false,
    held: labels(pr).includes("hold"),
  };
}

/** Why a PR isn't one to merge or ask about at all, or null. */
export function askRefusal(pr: RepoPr | null, number: number): string | null {
  if (!pr || pr.number !== number) return `no open PR #${number} in this project`;
  if (!pr.ours) return `#${number} isn't in this project's repo, ${pr.repo}`;
  if (pr.state === "merged") return `#${number} is already merged`;
  if (pr.state === "closed") return `#${number} is closed`;
  return null;
}

/** GitHub works out whether a PR merges after each push, and says so once
 *  it's asked. */
const undecided = (pr: RepoPr) => pr.mergeable === "UNKNOWN" || pr.mergeState === "UNKNOWN";

/** Why GitHub's copy of a PR doesn't merge now, or null when it may, at
 *  its `head` only. Whatever isn't known to be fine is refused. */
export function mergeRefusal(pr: RepoPr | null, number: number): string | null {
  const gone = askRefusal(pr, number);
  if (gone || !pr) return gone ?? `no open PR #${number} in this project`;
  const n = `#${number}`;
  if (pr.fork) return `${n} comes from a fork, so it's the user's to merge`;
  if (pr.state === "draft") return `${n} is a draft`;
  if (!/^[0-9a-f]{40,64}$/.test(pr.head)) return `GitHub didn't say which commit ${n} is at`;
  if (pr.checked !== pr.head) return `${n} was just pushed to; try again once its new commit has been checked`;
  if (pr.mergeable === "CONFLICTING" || pr.mergeState === "DIRTY") return `${n} conflicts with its base branch`;
  if (pr.rollup === null || pr.checks === "none") return `${n} has no checks on its latest commit`;
  const unpassed = `${n}'s checks haven't all passed`;
  if (pr.failing.length) return `${unpassed}: ${pr.failing.slice(0, 5).join(", ")} failed`;
  if (pr.checks === "pending") return `${unpassed}: some are still running`;
  if (pr.rollup !== "SUCCESS") return unpassed;
  if (!pr.ran) return `${n}'s checks were all skipped, so nothing has checked it`;
  if (pr.queue) return `${n}'s base branch merges through a queue, so it's the user's to merge`;
  if (undecided(pr)) return `GitHub hasn't worked out whether ${n} merges cleanly; try again in a minute`;
  if (pr.mergeState === "BLOCKED") return `GitHub won't merge ${n} yet: its base branch's rules aren't met (a review, say)`;
  if (pr.mergeState === "BEHIND") return `GitHub wants ${n} brought up to date with its base branch first`;
  if (pr.mergeState === "UNSTABLE") return unpassed;
  if (pr.mergeable !== "MERGEABLE" || !["CLEAN", "HAS_HOOKS"].includes(pr.mergeState)) return `GitHub doesn't say ${n} merges cleanly`;
  return null;
}

export interface MergeDeps {
  /** The PR from GitHub, asked now; null when the repo has none. */
  look: (number: number) => Promise<RepoPr | null>;
  /** Merge it, only while its branch is still at `head`. */
  merge: (number: number, head: string) => Promise<unknown>;
  wait: (ms: number) => Promise<unknown>;
  /** Why the lead may not merge any more, asked right before it, or null. */
  may: () => Promise<string | null>;
}

/** How often a PR GitHub hasn't decided on, or still shows open after its
 *  merge, is looked at, and how long between. */
const LOOKS = 4;
const LOOK_MS = 2_000;

/** Look a PR up and merge it at the commit it was seen green at. Throws
 *  with the reason when it doesn't merge; resolves with whether it was held. */
export async function mergeByNumber(number: number, deps: MergeDeps): Promise<{ held: boolean }> {
  let pr = await deps.look(number);
  for (let i = 1; i < LOOKS && pr && pr.state === "open" && undecided(pr); i++) {
    await deps.wait(LOOK_MS);
    pr = await deps.look(number);
  }
  const why = mergeRefusal(pr, number);
  if (why || !pr) throw new Error(why ?? `no open PR #${number} in this project`);
  const stopped = await deps.may();
  if (stopped) throw new Error(stopped);
  try {
    await deps.merge(number, pr.head);
  } catch (e) {
    // gh can give up on a merge that went through all the same.
    const after = await deps.look(number).catch(() => null);
    if (after?.state === "merged" && after.head === pr.head) return { held: pr.held };
    throw e;
  }
  for (let i = 0; i < LOOKS; i++) {
    if (i) await deps.wait(LOOK_MS);
    // gh said it merged: a look that fails now doesn't take that back.
    const after = await deps.look(number).catch(() => undefined);
    if (after === undefined || after?.state === "merged") return { held: pr.held };
  }
  throw new Error(`GitHub took the merge of #${number} but still shows it open; check it before trying again`);
}
