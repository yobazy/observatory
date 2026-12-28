import { treeName } from "../nebula/copies";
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
import { ContextMenu } from "./Menu";
import { ToneMark } from "./Marks";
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

/** A step the PR line offers: the first is its button, the rest its menu. */
type Act = {
  label: string;
  title: string;
  run: () => void;
  disabled?: boolean;
  ship?: boolean;
  /** Never the line's button, only in its menu. */
  menuOnly?: boolean;
  /** Housekeeping: drawn quieter in the narrow list. */
  tidy?: boolean;
};

/** A chip on the PR line: its short form shown, its words on hover and for
 *  a screen reader (GitLine's chips, in the PR's colors). */
function PrChip({ className, said, children }: { className?: string; said: string; children: React.ReactNode }) {
  return (
    <span className={`git-chip pr-chip${className ? ` ${className}` : ""}`} title={said}>
      <span className="pr-chip-shown" aria-hidden>
        {children}
      </span>
      <span className="sr-only">{said}</span>
    </span>
  );
}

/** Review comments: a speech bubble. */
function CommentGlyph() {
  return (
    <svg className="glyph" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M1.4 2.2c0-.6.4-1 1-1h5.2c.6 0 1 .4 1 1v3.6c0 .6-.4 1-1 1H4.4L2.4 8.6V6.8h0c-.6 0-1-.4-1-1z" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
    </svg>
  );
}

/** A band's pull request, as chips: its number, how its checks and review
 *  stand, its open threads, and the one next step it needs as a button at
 *  the end (opening it, addressing the review, merging, cleaning up once
 *  it's merged); any other step is in the ⋯ menu beside it. */
export function PrLine({ worktree, git }: { worktree: Worktree; git: GitStatus }) {
  const state = useAppState();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [resolving, setResolving] = useState<ReviewThread[] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  if (worktree.is_main) return null;
  const pr = state.prs[worktree.id];
  const branch = git.branch ?? treeName(worktree);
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

  // The line's chips, then its one next step as a button at the end; any
  // other step waits in the ⋯ menu beside it.
  const acts: Act[] = [];
  const cleanUpAct = (kind: Kind): Act => ({
    label: "Clean up",
    tidy: true,
    title: dirty ? "There are uncommitted changes here" : "Delete this worktree, and its local branch if it's merged",
    run: () => confirmCleanUp(false, kind),
  });
  const chips: React.ReactNode[] = [];
  if (!pr || pr.kind === "unavailable") {
    // No word from GitHub; a deleted upstream still says the work landed.
    if (git.upstreamGone) acts.push(cleanUpAct("gone"));
  } else if (pr.kind === "none") {
    if (canOpenPr(git)) {
      chips.push(<span className="git-muted">no PR yet</span>);
      acts.push({
        label: busy ? "Opening…" : "Open PR",
        title: "Open a pull request from this branch's commits (gh pr create --fill)",
        run: () =>
          void run(async () => {
            const url = await createPr(worktree);
            flash(`Opened a pull request for ${branch}`);
            void openLink(url);
          }),
      });
      acts.push({
        label: "Draft the pull request…",
        title: "Draft the title and description from the branch's diff with your agent CLI, read-only, to edit before opening",
        run: () => setDrafting(true),
      });
    } else if (git.upstreamGone) acts.push(cleanUpAct("gone"));
  } else {
    const p = pr.pr;
    const done = p.state === "merged" || p.state === "closed";
    const landed = p.state === "merged" && holdsPrWork(p, git.head) && !dirty;
    const taker = takerFor(state, worktree.id);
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
    // "checks pass" goes without saying on the line: it's on the number's hover.
    const quiet = !done && p.checks === "passing" ? ["checks pass"] : [];
    chips.push(
      <button className="link-btn pr-link" onClick={() => void openLink(p.url)} title={`${p.title}\n${[STATE_LABEL[p.state], ...quiet].join(" · ")}\n${p.url}`}>
        #{p.number}
        {/* Open goes without saying; a draft, merged or closed PR says so. */}
        {p.state === "open" && <span className="sr-only"> open</span>}
      </button>,
    );
    if (p.state !== "open") chips.push(<span className={`pr-state pr-${p.state}`}>{STATE_LABEL[p.state]}</span>);
    // Every blocker stays on the line as a chip. A failing check is the
    // button that fixes it.
    if (!done && p.checks === "failing") {
      const n = p.failing.length;
      const who =
        taker.kind === "busy"
          ? `${taker.agent.name} is mid-turn: fixing them is queued until it finishes`
          : taker.kind === "agent"
            ? `Click to ask ${taker.agent.name} to fix them`
            : "Click to start an agent to fix them";
      chips.push(
        <button className="git-chip pr-chip is-bad" disabled={busy} onClick={fixCi} title={`Failing: ${p.failing.join(", ")}\n${who}`}>
          {/* One failing check by its name; several, how many. */}
          <span className="pr-chip-shown" aria-hidden>
            ✕{n === 1 ? <span className="pr-check-name">{p.failing[0]}</span> : n}
          </span>
          <span className="sr-only">{n === 1 ? "1 check failing" : `${n} checks failing`}. Fix</span>
        </button>,
      );
    }
    if (!done && p.checks === "pending")
      chips.push(
        <PrChip said="Checks running">
          <ToneMark tone="pending" />
          checks
        </PrChip>,
      );
    if (!done && p.conflicts)
      chips.push(
        <PrChip className="is-warn" said="Conflicts with its base branch">
          conflicts
        </PrChip>,
      );
    if (!done && p.review === "changes")
      chips.push(
        <PrChip className="is-warn" said="Changes requested">
          changes
        </PrChip>,
      );
    if (!done && p.review === "approved")
      chips.push(
        <PrChip className="is-good" said="Approved">
          <ToneMark tone="good" />
        </PrChip>,
      );
    if (open.length)
      chips.push(
        <button
          className="git-chip pr-chip"
          onClick={() => showPrPanel(worktree.id) || void openLink(p.url)}
          title={`${open.map((t) => `${threadPlace(t)}: ${t.comments[0]?.body.split("\n")[0] ?? ""}`).join("\n")}\nClick to read them with their code, and pick what goes to the agent`}
        >
          <CommentGlyph />
          <span aria-hidden>{open.length}</span>
          <span className="sr-only">{open.length} unresolved</span>
        </button>,
      );
    if (step?.kind === "armed")
      chips.push(
        <PrChip className="pr-armed" said={p.review === "required" ? "Will merge once approved and checks pass" : "Will merge when checks pass"}>
          auto-merge
        </PrChip>,
      );
    if (step?.kind === "queued")
      chips.push(
        <PrChip className="pr-armed" said="In the merge queue">
          in queue
        </PrChip>,
      );
    if (step?.kind === "auto-off")
      chips.push(
        <PrChip
          className="is-quiet"
          said="Merge once checks pass: this repository has auto-merge turned off, so a pull request can't be set to merge on its own when its checks pass. Turn on “Allow auto-merge” in the repository's settings on GitHub, or merge once the checks pass."
        >
          merge after checks
        </PrChip>,
      );
    if (p.state === "merged" && !!git.head && !!p.headOid && !holdsPrWork(p, git.head))
      chips.push(
        <PrChip className="is-quiet" said="New commits since it merged">
          new commits
        </PrChip>,
      );
    // Once the agent has pushed after a review, marking what it fixed comes
    // first; sending the review again waits in the menu.
    if (toResolve.length > 0)
      acts.push({ label: "Mark resolved…", title: "The agent has pushed since you sent it the review: pick the threads it addressed", run: () => setResolving(toResolve) });
    if (open.length > 0)
      acts.push({
        label: "Address review",
        title: `Send the ${open.length === 1 ? "open thread" : `${open.length} open threads`} (file, line and comments) to the agent on ${branch}.\n${handTitle("the review")}`,
        run: () => void run(async () => flash(await addressReview(worktree, p, branch))),
      });
    if (p.state === "draft")
      acts.push({
        label: busy ? "Marking…" : "Mark ready",
        title: `Take #${p.number} out of draft so it can be reviewed and merged (gh pr ready)`,
        run: () =>
          void run(async () => {
            await readyPr(worktree, p);
            flash(`Marked #${p.number} ready for review`);
          }),
      });
    if (step?.kind === "merge" || step?.kind === "blocked")
      acts.push({
        label: step.kind === "merge" && p.mergeQueue ? "Add to merge queue" : "Merge",
        title: step.kind === "blocked" ? "It needs an approving review first" : p.mergeQueue ? `Add #${p.number} to its base branch's merge queue` : `Merge #${p.number} on GitHub`,
        run: () => confirmMerge(p),
        disabled: step.kind === "blocked",
        ship: true,
      });
    if (step?.kind === "when-ready")
      acts.push({
        label: "Merge when ready",
        title: `Have GitHub ${p.mergeQueue ? "add it to the merge queue" : "merge it"} on its own once its checks pass${p.review === "required" ? " and it's approved" : ""}`,
        run: () => confirmMerge(p, true),
        ship: true,
      });
    // Merging on its own needs nothing from you: undoing it is in the menu.
    if (step?.kind === "armed" || step?.kind === "queued")
      acts.push({
        label: step.kind === "queued" ? "Take out of the merge queue" : "Turn off auto-merge",
        title: step.kind === "queued" ? "Take it out of the merge queue" : "Turn off auto-merge (gh pr merge --disable-auto)",
        menuOnly: true,
        run: () =>
          void run(async () => {
            await cancelAutoMerge(worktree, p);
            flash(step.kind === "queued" ? `Took #${p.number} out of the merge queue` : `#${p.number} won't merge on its own now`);
          }),
      });
    if (done) acts.push(cleanUpAct(p.state === "closed" ? "closed" : landed ? "landed" : "merged-newer"));
  }
  if (!chips.length && !acts.length) return null;
  if (pr && pr.kind !== "unavailable")
    acts.push({ label: "Check GitHub again", title: "Check GitHub again", run: () => void refreshPrs([worktree.id]), menuOnly: true });
  const first = acts.find((a) => !a.menuOnly);
  const more = acts.filter((a) => a !== first && !a.disabled);

  return (
    <>
      <p className="pr-line">
        <PrGlyph />
        {chips.map((c, i) => (
          <span key={i} className="pr-part">
            {c}
          </span>
        ))}
        {(first || more.length > 0) && (
          <span className="pr-acts">
            {first && (
              <button className={`btn btn-sm${first.ship ? " btn-ship" : ""}${first.tidy ? " is-tidy" : ""}`} disabled={busy || first.disabled} onClick={first.run} title={first.title}>
                {first.label}
              </button>
            )}
            {more.length > 0 && (
              <button
                className="icon-btn pr-more"
                aria-haspopup="menu"
                aria-expanded={!!menu}
                aria-label={`More for ${branch}'s pull request`}
                title={more.map((a) => a.label).join(", ")}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setMenu({ x: r.left, y: r.bottom + 4 });
                }}
              >
                ⋯
              </button>
            )}
          </span>
        )}
      </p>
      {menu && (
        <ContextMenu
          {...menu}
          label={`${branch}'s pull request`}
          items={more.map((a) => ({ label: a.label, run: a.run }))}
          onClose={() => setMenu(null)}
        />
      )}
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

/** A pull request, wherever one is marked (the PR line, a turn's marks). */
export function PrGlyph({ size = 12, className = "pr-glyph" }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" aria-hidden>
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
