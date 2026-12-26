// The inspector's PR and Servers tabs: the branch's pull request from what
// the app already polls (prs.ts), with the band's own actions under it and
// its review comments and failing checks to pick from (PrPanel.tsx); and
// the checkout's run command and the dev servers its thread started, with
// Start and Stop.
import { headName, treeName } from "../nebula/copies";
import { flash, setState, useAppState } from "../nebula/store";
import { runTerminal, stopRun } from "../nebula/runs";
import { portOf } from "../nebula/serving";
import type { PullRequest } from "../nebula/prs";
import type { Agent, Worktree } from "../nebula/types";
import { PrLine } from "./Pr";
import { PrPanel } from "./PrPanel";
import { openLink, openServer, PlayGlyph, pretty, RunSetupDialog, StopGlyph, useStart } from "./Run";
import { Empty } from "./Marks";

const STATE_WORD: Record<PullRequest["state"], string> = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" };

const CHECKS_WORD: Record<PullRequest["checks"], string> = {
  none: "No checks",
  passing: "Checks pass",
  pending: "Checks running",
  failing: "Checks failing",
};

const REVIEW_WORD: Record<NonNullable<PullRequest["review"]>, string> = {
  approved: "Approved",
  changes: "Changes requested",
  required: "Needs an approving review",
};

export function InspectorPr({ worktree }: { worktree: Worktree }) {
  const state = useAppState();
  const git = state.git[worktree.id];
  const status = git && !("error" in git) ? git : null;
  const pr = state.prs[worktree.id];
  if (worktree.is_main) return <Empty className="insp-empty" icon="pr" line="The main checkout has no pull request. A thread on its own branch shows its PR here." />;
  if (!status) return <p className="insp-empty">{git && "error" in git ? `git: ${git.error.split("\n")[0]}` : "Reading the branch…"}</p>;
  const branch = headName(worktree, status);
  return (
    <div className="insp-scroll insp-pad">
      {!pr ? (
        <p className="insp-empty">Asking GitHub about {branch}…</p>
      ) : pr.kind === "unavailable" ? (
        <p className="insp-empty">Couldn't ask GitHub: {pr.reason}</p>
      ) : pr.kind === "none" ? (
        <Empty className="insp-empty" icon="pr" line="No pull request yet. Once this branch is pushed and opened as a PR, it shows here." title={`Nothing open on GitHub for ${branch}.`} />
      ) : (
        <PrCard pr={pr.pr} />
      )}
      <div className="insp-pr-line">
        <PrLine worktree={worktree} git={status} />
      </div>
      {pr?.kind === "found" && (pr.pr.state === "open" || pr.pr.state === "draft") && (
        <PrPanel key={`${pr.pr.number}@${pr.pr.headOid}`} worktree={worktree} pr={pr.pr} branch={branch} />
      )}
    </div>
  );
}

function PrCard({ pr }: { pr: PullRequest }) {
  const done = pr.state === "merged" || pr.state === "closed";
  const unresolved = done ? 0 : (pr.threads?.length ?? 0);
  return (
    <section className="insp-card" aria-label={`Pull request #${pr.number}`}>
      <p className="insp-pr-head">
        <span className={`pr-state pr-${pr.state}`}>{STATE_WORD[pr.state]}</span>
        <span className="insp-pr-num">#{pr.number}</span>
      </p>
      <h3 className="insp-pr-title">{pr.title}</h3>
      {!done && (
        <ul className="insp-facts">
          <li className={`insp-checks is-${pr.checks}`}>
            <span className="insp-fact-dot" aria-hidden />
            {CHECKS_WORD[pr.checks]}
            {pr.checks === "failing" && pr.failing.length > 0 && (
              <ul className="insp-failing">
                {pr.failing.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            )}
          </li>
          {pr.review && <li className={pr.review === "changes" ? "is-loud" : undefined}>{REVIEW_WORD[pr.review]}</li>}
          {pr.conflicts && <li className="is-loud">Conflicts with its base</li>}
          {unresolved > 0 && <li>{unresolved} unresolved {unresolved === 1 ? "thread" : "threads"}</li>}
          {pr.autoMerge && <li>Merges when its checks pass</li>}
          {pr.queued && <li>In the merge queue</li>}
        </ul>
      )}
      <button className="btn btn-sm" onClick={() => void openLink(pr.url)} title={pr.url}>
        Open in browser ↗
      </button>
    </section>
  );
}

export function InspectorServers({ worktree, agent }: { worktree: Worktree; agent: Agent | undefined }) {
  const state = useAppState();
  const term = runTerminal(state, worktree.id);
  const live = !!term?.alive;
  const url = term ? state.runUrls[term.id] : undefined;
  const { busy, setup, setSetup, start } = useStart(worktree);
  const agentRows = agent ? (state.agentUrls[agent.id] ?? []) : [];
  return (
    <div className="insp-scroll insp-pad">
      <section className="insp-card" aria-label="Run command">
        <p className="insp-card-head">
          <span className={live ? "live-dot" : "down-dot"} aria-hidden />
          <span className="insp-card-title">Run command</span>
          {live ? (
            <button className="btn btn-sm" onClick={() => void stopRun(worktree.id).catch((e) => flash(String(e)))} title="Stop the run command">
              <StopGlyph /> Stop
            </button>
          ) : (
            <button className="btn btn-sm" onClick={() => void start()} disabled={busy} title={`Run the project's start command on ${treeName(worktree)}`}>
              <PlayGlyph /> {busy ? "Starting…" : "Start"}
            </button>
          )}
        </p>
        {term?.run_command && <code className="insp-cmd">{term.run_command}</code>}
        {!live && <span className="git-muted">Not running. Start runs the project's run command in this checkout.</span>}
        {live &&
          (url ? (
            <button className="link-btn insp-url" onClick={(e) => openServer(e, url)} title={`Open ${url} here (⌥-click: in your browser)`}>
              {pretty(url)} ↗
            </button>
          ) : (
            <span className="git-muted">Waiting for an address…</span>
          ))}
        {term && (
          <button className="link-btn insp-quiet" onClick={() => setState({ selectedSession: { Terminal: term.id } })}>
            Show its terminal
          </button>
        )}
      </section>
      {agentRows.length > 0 && (
        <section className="insp-card" aria-label="Started by this thread">
          <p className="insp-card-head">
            <span className="insp-card-title">Started by {agent!.name}</span>
          </p>
          <ul className="insp-servers">
            {agentRows.map((r) => (
              <li key={r.url}>
                <span className={r.live ? "live-dot" : "down-dot"} aria-hidden />
                <button
                  className="link-btn insp-url"
                  onClick={(e) => openServer(e, r.url, agent!.id)}
                  title={r.live ? `Open ${r.url} here (⌥-click: in your browser)` : `Nothing answers at ${r.url} now. Open it anyway`}
                >
                  {pretty(r.url)}
                </button>
                <span className="insp-port">:{portOf(r.url)}</span>
                {!r.live && <span className="git-muted">stopped</span>}
              </li>
            ))}
          </ul>
          <button className="link-btn insp-quiet" onClick={() => setState({ view: "activity" })} title="What's running in each project, with Stop and Force quit (⌥⌘U)">
            Stop one in Activity
          </button>
        </section>
      )}
      {setup && <RunSetupDialog worktree={worktree} onClose={() => setSetup(false)} onSaved={() => void start()} />}
    </div>
  );
}
