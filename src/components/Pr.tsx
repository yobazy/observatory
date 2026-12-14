import { useState } from "react";
import { flash, getState, useAppState } from "../nebula/store";
import { changedFiles, type GitStatus } from "../nebula/git";
import { needsForce, takerFor } from "../nebula/actions";
import { holdsPrWork } from "../nebula/autoclean";
import { handToBranch } from "../nebula/queue";
import {
  addressReview,
  autoMergePr,
  cancelAutoMerge,
  cleanUp,
  createPr,
  fixCiPrompt,
  mergePr,
  readyPr,
  refreshPrs,
  resolveThreads,
  reviewHandoff,
  type PullRequest,
} from "../nebula/prs";
import { mergeStep, threadPlace, threadsToResolve, type ReviewThread } from "../nebula/prReview";
import { openLink } from "./Run";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { DraftDialog } from "./DraftDialog";
import { ResolveDialog } from "./PrReview";
import { showPrPanel } from "./Inspector";
import type { Worktree } from "../nebula/types";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const STATE_LABEL: Record<PullRequest["state"], string> = {
  open: "open",
  draft: "draft",
  merged: "merged",
  closed: "closed",
};

/** Whether the branch is pushed and has work main lacks: what a PR needs. */
function canOpenPr(git: GitStatus): boolean {
  return !!git.upstream && !git.upstreamGone && (git.baseAhead ?? 0) > 0;
}

/** A band's pull request: where it stands, and the one next step it needs —
 *  opening it, fixing its CI, or cleaning up once it's merged. */
export function PrLine({ worktree, git }: { worktree: Worktree; git: GitStatus }) {
  const state = useAppState();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [resolving, setResolving] = useState<ReviewThread[] | null>(null);
  if (worktree.is_main) return null;
  const pr = state.prs[worktree.id];
  const branch = git.branch ?? worktree.branch;
  const dirty = changedFiles(git) > 0;

  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await what();
    } catch (e) {
      flash(errText(e));
    } finally {
      setBusy(false);
    }
  };

  // How Clean up treats this branch: "landed" when the PR merged at the
  // commit that's checked out, so nothing here can be lost; otherwise the
  // branch is only deleted if git agrees its commits are merged.
  type Kind = "landed" | "merged-newer" | "closed" | "gone";
  const confirmCleanUp = (force: boolean, kind: Kind) =>
    setDialog({
      kind: "confirm",
      title: `Clean up ${branch}?`,
      message: force
        ? "The checkout has changes git won't drop on its own. Cleaning up anyway loses them."
        : {
            landed: `Its pull request is merged. This deletes the worktree at ${worktree.path}, its sessions, and the local ${branch} branch. The remote is left as it is.`,
            "merged-newer": `Its pull request is merged, but this branch has commits made after it. This deletes the worktree and its sessions; the local branch is kept if git says those commits aren't merged anywhere.`,
            closed: `Its pull request was closed without merging. This deletes the worktree and its sessions; the local ${branch} branch is kept unless git says its commits are merged.`,
            gone: `The remote branch is gone, which usually means it was merged. This deletes the worktree and its sessions; the local ${branch} branch is kept unless git says its commits are merged.`,
          }[kind],
      confirm: force ? "Clean up anyway" : "Clean up",
      onConfirm: async () => {
        try {
          await cleanUp(worktree, force, kind === "landed");
        } catch (e) {
          // Only a dirty checkout earns the offer to force; anything else
          // (a lost connection, a locked worktree) is just the error.
          if (!force && needsForce(e)) {
            confirmCleanUp(true, kind);
            return false;
          }
          throw e;
        }
      },
    });

  // Merging is the last step on GitHub; cleaning up the checkout is the
  // next one here, so it's offered straight after when nothing would be lost.
  // Merge when ready asks GitHub to merge once checks pass, and a queue
  // may merge it quickly, so what happened is read back from GitHub.
  const confirmMerge = (p: PullRequest, whenReady = false) =>
    setDialog({
      kind: "confirm",
      title: p.mergeQueue ? `Add #${p.number} to the merge queue?` : whenReady ? `Merge #${p.number} when ready?` : `Merge #${p.number}?`,
      message: p.mergeQueue
        ? `“${p.title}” joins its base branch's merge queue${whenReady ? " once its checks pass" : ""}, and GitHub merges it when the queue's checks pass. It won't be added if the branch has moved on GitHub since this app last checked.`
        : whenReady
          ? `“${p.title}” merges into its base on GitHub on its own once its checks pass${p.review === "required" ? " and it's approved" : ""}, as a squash where the repository allows one. You can cancel until then. It won't be set up if the branch has moved on GitHub since this app last checked.`
          : `“${p.title}” merges into its base on GitHub, as a squash where the repository allows one. It won't merge if the branch has moved on GitHub since this app last checked.`,
      confirm: p.mergeQueue ? "Add to queue" : whenReady ? "Merge when ready" : "Merge",
      safe: true,
      onConfirm: async () => {
        const auto = whenReady || p.mergeQueue;
        const how = auto ? await autoMergePr(worktree, p) : await mergePr(worktree, p);
        const now = getState().prs[worktree.id];
        const after = now?.kind === "found" ? now.pr : null;
        // A plain Merge has merged, whatever the line read back says.
        if (auto && after?.state !== "merged") {
          flash(
            after?.queued
              ? `Added #${p.number} to the merge queue`
              : p.mergeQueue
                ? `#${p.number} joins the merge queue once its checks pass`
                : `#${p.number} will merge when its checks pass`,
          );
          return;
        }
        flash(`Merged #${p.number} (${how})`);
        if (!dirty && git.head === p.headOid) {
          confirmCleanUp(false, "landed");
          return false;
        }
      },
    });

  const cleanUpButton = (kind: Kind) => (
    <button
      className="btn btn-sm"
      disabled={busy}
      onClick={() => confirmCleanUp(false, kind)}
      title={dirty ? "There are uncommitted changes here" : "Delete this worktree, and its local branch if it's merged"}
    >
      Clean up
    </button>
  );

  let body: React.ReactNode = null;
  if (!pr || pr.kind === "unavailable") {
    // No word from GitHub; a deleted upstream still says the work landed.
    if (git.upstreamGone) body = <>{cleanUpButton("gone")}</>;
  } else if (pr.kind === "none") {
    if (canOpenPr(git))
      body = (
        <>
          <span className="git-muted">No pull request yet</span>
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const url = await createPr(worktree);
                flash(`Opened a pull request for ${branch}`);
                void openLink(url);
              })
            }
            title="Open a pull request from this branch's commits (gh pr create --fill)"
          >
            {busy ? "Opening…" : "Open PR"}
          </button>
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => setDrafting(true)}
            title="Draft the title and description from the branch's diff with your agent CLI, read-only, to edit before opening"
          >
            Draft
          </button>
        </>
      );
    else if (git.upstreamGone) body = cleanUpButton("gone");
  } else {
    const p = pr.pr;
    const done = p.state === "merged" || p.state === "closed";
    const landed = p.state === "merged" && holdsPrWork(p, git.head) && !dirty;
    const taker = takerFor(state, worktree.id);
    // One quiet sentence; only the part that needs you takes color, and when
    // there's a fix to hand (failing checks), that part is the button for it.
    const loud = done ? null : p.checks === "failing" ? "checks" : p.conflicts ? "conflicts" : p.review === "changes" ? "changes" : null;
    const fixCi = () => void run(async () => flash(await handToBranch(worktree.id, fixCiPrompt(p, branch), `fix CI on ${branch}`)));
    const handTitle = (what: string) =>
      taker.kind === "busy"
        ? `${taker.agent.name} is mid-turn: ${what} is queued until it finishes`
        : taker.kind === "agent"
          ? `Ask ${taker.agent.name} to work through them`
          : "Start an agent to work through them";
    const open = done ? [] : (p.threads ?? []);
    const toResolve = done ? [] : threadsToResolve(reviewHandoff(worktree.id), p);
    const step = mergeStep(p);
    const parts: React.ReactNode[] = [];
    if (!done && p.checks === "failing")
      parts.push(
        <button
          key="checks"
          className="link-btn pr-loud"
          disabled={busy}
          onClick={fixCi}
          title={`Failing: ${p.failing.join(", ")}\n${
            taker.kind === "busy"
              ? `${taker.agent.name} is mid-turn: fixing them is queued until it finishes`
              : taker.kind === "agent"
                ? `Click to ask ${taker.agent.name} to fix them`
                : "Click to start an agent to fix them"
          }`}
        >
          {p.failing.length === 1 ? "1 check failing" : `${p.failing.length} checks failing`}
        </button>,
      );
    // The line keeps what needs you and what you can click; the plain facts
    // around them are on hover over the PR's number.
    const quiet: string[] = [];
    if (!done && p.checks === "pending") parts.push(<span key="checks">checks running</span>);
    else if (!done && p.checks === "passing") quiet.push("checks pass");
    if (!done && p.conflicts) {
      if (loud === "conflicts") parts.push(<span key="conflicts" className="pr-loud">conflicts with base</span>);
      else quiet.push("conflicts with base");
    }
    if (!done && p.review === "changes") {
      if (loud === "changes") parts.push(<span key="changes" className="pr-loud">changes requested</span>);
      else quiet.push("changes requested");
    }
    if (!done && p.review === "approved") parts.push(<span key="approved">approved</span>);
    if (open.length)
      parts.push(
        <button
          key="threads"
          className="link-btn"
          onClick={() => showPrPanel(worktree.id) || void openLink(p.url)}
          title={`${open.map((t) => `${threadPlace(t)}: ${t.comments[0]?.body.split("\n")[0] ?? ""}`).join("\n")}\nClick to read them with their code, and pick what goes to the agent`}
        >
          {open.length} unresolved
        </button>,
      );
    if (step?.kind === "armed") parts.push(<span key="auto" className="pr-armed">{p.review === "required" ? "will merge once approved and checks pass" : "will merge when checks pass"}</span>);
    if (step?.kind === "queued") parts.push(<span key="auto" className="pr-armed">in the merge queue</span>);
    body = (
      <>
        <span className="pr-sentence">
          <button
            className="link-btn pr-link"
            onClick={() => void openLink(p.url)}
            title={`${p.title}\n${[STATE_LABEL[p.state], ...quiet].join(" · ")}\n${p.url}`}
          >
            #{p.number}
          </button>
          {/* Open goes without saying; a draft, merged or closed PR says so. */}
          {p.state !== "open" && (
            <>
              {" "}
              <span className={`pr-state pr-${p.state}`}>{STATE_LABEL[p.state]}</span>
            </>
          )}
          {p.state === "open" && <span className="sr-only"> open</span>}
          {parts.map((part, i) => (
            <span key={i}>
              <span className="pr-sep" aria-hidden>
                {" · "}
              </span>
              {part}
            </span>
          ))}
        </span>
        {p.state === "draft" && (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await readyPr(worktree, p);
                flash(`Marked #${p.number} ready for review`);
              })
            }
            title={`Take #${p.number} out of draft so it can be reviewed and merged (gh pr ready)`}
          >
            {busy ? "Marking…" : "Mark ready"}
          </button>
        )}
        {open.length > 0 && (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                flash(await addressReview(worktree, p, branch));
              })
            }
            title={`Send the ${open.length === 1 ? "open thread" : `${open.length} open threads`} (file, line and comments) to the agent on ${branch}.\n${handTitle("the review")}`}
          >
            Address review
          </button>
        )}
        {toResolve.length > 0 && (
          <button className="btn btn-sm" disabled={busy} onClick={() => setResolving(toResolve)} title="The agent has pushed since you sent it the review: pick the threads it addressed">
            Mark resolved…
          </button>
        )}
        {(step?.kind === "merge" || step?.kind === "blocked") && (
          <button
            className="btn btn-sm btn-ship"
            disabled={busy || step.kind === "blocked"}
            onClick={() => confirmMerge(p)}
            title={step.kind === "blocked" ? "It needs an approving review first" : p.mergeQueue ? `Add #${p.number} to its base branch's merge queue` : `Merge #${p.number} on GitHub`}
          >
            {step.kind === "merge" && p.mergeQueue ? "Add to merge queue" : "Merge"}
          </button>
        )}
        {step?.kind === "when-ready" && (
          <button
            className="btn btn-sm btn-ship"
            disabled={busy}
            onClick={() => confirmMerge(p, true)}
            title={`Have GitHub ${p.mergeQueue ? "add it to the merge queue" : "merge it"} on its own once its checks pass${p.review === "required" ? " and it's approved" : ""}`}
          >
            Merge when ready
          </button>
        )}
        {step?.kind === "auto-off" && (
          <span
            className="git-muted"
            title="This repository has auto-merge turned off, so a pull request can't be set to merge on its own when its checks pass. Turn on “Allow auto-merge” in the repository's settings on GitHub, or merge once the checks pass."
          >
            merge once checks pass
          </span>
        )}
        {(step?.kind === "armed" || step?.kind === "queued") && (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await cancelAutoMerge(worktree, p);
                flash(step.kind === "queued" ? `Took #${p.number} out of the merge queue` : `#${p.number} won't merge on its own now`);
              })
            }
            title={step.kind === "queued" ? "Take it out of the merge queue" : "Turn off auto-merge (gh pr merge --disable-auto)"}
          >
            Cancel
          </button>
        )}
        {p.state === "merged" && !!git.head && !!p.headOid && !holdsPrWork(p, git.head) && (
          <span className="git-muted">new commits since</span>
        )}
        {done && cleanUpButton(p.state === "closed" ? "closed" : landed ? "landed" : "merged-newer")}
      </>
    );
  }
  if (!body) return null;

  return (
    <>
      <p className="pr-line">
        <PrGlyph />
        {body}
        {pr && pr.kind !== "unavailable" && (
          <button
            className="icon-btn pr-refresh"
            onClick={() => void refreshPrs([worktree.id])}
            title="Check GitHub again"
            aria-label="Check the pull request again"
          >
            ↻
          </button>
        )}
      </p>
      {dialog && <ConfirmDialog d={dialog} onClose={() => setDialog(null)} />}
      {resolving && pr?.kind === "found" && (
        <ResolveDialog
          number={pr.pr.number}
          threads={resolving}
          onClose={() => setResolving(null)}
          onResolve={async (picked) => {
            const n = await resolveThreads(worktree, pr.pr, picked);
            if (picked.length) flash(n === 1 ? `Resolved 1 thread on #${pr.pr.number}` : `Resolved ${n} threads on #${pr.pr.number}`);
          }}
        />
      )}
      {drafting && (
        <DraftDialog
          worktree={worktree}
          kind="pr"
          onClose={() => setDrafting(false)}
          onUse={async (text) => {
            const url = await createPr(worktree, false, text);
            flash(`Opened a pull request for ${branch}`);
            void openLink(url);
          }}
        />
      )}
    </>
  );
}

function PrGlyph() {
  return (
    <svg className="pr-glyph" width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path
        d="M4 3.5a1.5 1.5 0 1 1 0 .01M4 5v6m0 1.5a1.5 1.5 0 1 1 0-.01M12 12.5a1.5 1.5 0 1 1 0-.01M12 11V6.5a2 2 0 0 0-2-2H7.5m1.5-2-2 2 2 2"
        stroke="currentColor"
        strokeWidth="1.4"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
