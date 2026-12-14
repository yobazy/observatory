// One click to get a branch shipped by an agent on it: commit and push,
// push, or resolve conflicts, with Draft to write the commit message first.
// In the narrow river list it's a short name and Draft's pencil.
import { useState } from "react";
import { flash, useAppState } from "../nebula/store";
import { commitWith } from "../nebula/drafting";
import { shipKind, type GitStatus } from "../nebula/git";
import { runOnWorktree, SHIP_LABEL, shipPrompt, shipWhat, takerFor } from "../nebula/actions";
import type { Worktree } from "../nebula/types";
import { DraftDialog } from "./DraftDialog";
import { DraftGlyph, UpGlyph } from "./SessionsParts";

/** Ship's name in the narrow list, where its buttons sit over the branch. */
const SHIP_SHORT: Record<keyof typeof SHIP_LABEL, string> = { resolve: "Resolve", commit: "Commit", push: "Push" };

/** One click to get a branch shipped, by an agent on it. */
export function ShipButton({ worktree, git, compact }: { worktree: Worktree; git: GitStatus; compact?: boolean }) {
  const state = useAppState();
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const kind = shipKind(git, worktree);
  if (!kind || !git.branch) return null;
  const branch = git.branch;
  const taker = takerFor(state, worktree.id);
  const blocked = taker.kind === "busy" || sending;
  const why =
    taker.kind === "busy"
      ? taker.agent.status === "fresh"
        ? `${taker.agent.name} is still starting up`
        : `${taker.agent.name} is still working on this branch`
      : taker.kind === "agent"
        ? `Ask ${taker.agent.name} to ${shipWhat(kind, branch)}`
        : `Start an agent to ${shipWhat(kind, branch)}`;

  return (
    <>
      <button
        className={`btn btn-sm btn-ship${kind === "resolve" ? " is-resolve" : ""}`}
        aria-disabled={blocked}
        aria-label={`${SHIP_LABEL[kind]} ${branch}. ${why}`}
        title={why}
        onClick={async () => {
          if (blocked) {
            flash(why);
            return;
          }
          setSending(true);
          try {
            await runOnWorktree(worktree.id, shipPrompt(kind, git), shipWhat(kind, branch));
          } catch (e) {
            flash(e instanceof Error ? e.message : String(e));
          } finally {
            // The agent takes a moment to report it's running; don't double-send.
            setTimeout(() => setSending(false), 2500);
          }
        }}
      >
        <UpGlyph />
        {sending ? "Sending…" : compact ? SHIP_SHORT[kind] : SHIP_LABEL[kind]}
      </button>
      {kind === "commit" && (
        <button
          className={compact ? "icon-btn" : "btn btn-sm"}
          aria-disabled={blocked}
          aria-label={compact ? `Draft the commit message for ${branch}` : undefined}
          title="Draft the commit message from the diff with your agent CLI, read-only, to edit before committing"
          onClick={() => (blocked ? flash(why) : setDrafting(true))}
        >
          {compact ? <DraftGlyph /> : "Draft"}
        </button>
      )}
      {drafting && (
        <DraftDialog
          worktree={worktree}
          kind="commit"
          onClose={() => setDrafting(false)}
          onUse={async ({ body }) => {
            setSending(true);
            try {
              await runOnWorktree(worktree.id, commitWith(shipPrompt("commit", git), body), shipWhat("commit", branch));
            } finally {
              setTimeout(() => setSending(false), 2500);
            }
          }}
        />
      )}
      <span className="sr-only" aria-live="polite">
        {sending ? `Sending to ${taker.kind === "agent" ? taker.agent.name : "a new agent"}` : ""}
      </span>
    </>
  );
}

