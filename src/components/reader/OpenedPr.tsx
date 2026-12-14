// The pull requests a turn opened, at its end: "Opened acme/shop#42 ·
// title", how it stands (open, draft, merged, closed), its size and its
// checks, from the same lookup the branch's PR line uses.
import { memo, useContext } from "react";
import { useStore } from "../../nebula/store";
import { prRef, useOpenedPr } from "../../nebula/openedPr";
import type { PullRequest } from "../../nebula/prFold";
import { Where } from "./Md";
import { Counts } from "./Diffs";

const CHECKS: Record<PullRequest["checks"], string> = {
  none: "",
  passing: "Checks passing",
  pending: "Checks running",
  failing: "Checks failing",
};

function openUrl(url: string) {
  void import("@tauri-apps/plugin-opener").then(({ openUrl }) => openUrl(url)).catch(() => {});
}

/** One PR a turn opened, as a row that opens it on GitHub.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/pull-requests/NativeChatOpenedPullRequestCard.tsx */
function OpenedPr({ url, path, own }: { url: string; path: string; own: PullRequest | null }) {
  const pr = useOpenedPr(url, path, own);
  const ref = prRef(url);
  const name = ref ? `${ref.repo}#${ref.number}` : url;
  const checks = pr ? CHECKS[pr.checks] : "";
  return (
    <a
      className="rd-opened-pr"
      href={url}
      title={`Open ${name} on GitHub`}
      onClick={(e) => {
        e.preventDefault();
        openUrl(url);
      }}
    >
      <svg className="rd-opened-glyph" width="14" height="14" viewBox="0 0 16 16" aria-hidden>
        <circle cx="4.5" cy="3.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="4.5" cy="12.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="11.5" cy="12.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M4.5 5.1v5.8M11.5 10.9V6.5c0-1.1-.9-2-2-2H7.2m1.6-1.6L7.2 4.5l1.6 1.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="rd-opened-what">
        Opened <span className="rd-opened-name">{name}</span>
        {pr?.title && <span className="rd-opened-title"> · {pr.title}</span>}
      </span>
      {pr && <span className={`rd-opened-state is-${pr.state}`}>{pr.state}</span>}
      {pr?.added !== undefined && <Counts added={pr.added} removed={pr.removed ?? 0} />}
      {checks && <span className={`rd-opened-ci is-${pr!.checks}`} title={checks} role="img" aria-label={checks} />}
    </a>
  );
}

/** The PRs a finished turn opened, under its last reply. */
export const OpenedPrs = memo(function OpenedPrs({ urls }: { urls: string[] }) {
  const where = useContext(Where);
  // The branch's own PR, which the app polls already.
  const own = useStore((s) => {
    const agent = s.agents[where.from];
    const p = agent ? s.prs[agent.worktree_id] : undefined;
    return p?.kind === "found" ? p.pr : null;
  });
  return (
    <div className="rd-opened-prs" aria-label="Pull requests this turn opened">
      {urls.map((u) => (
        <OpenedPr key={u} url={u} path={where.root} own={own} />
      ))}
    </div>
  );
});
