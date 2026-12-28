import { treeName } from "../nebula/copies";
import { useEffect, useRef, useState } from "react";
import { useOverlayKeys } from "./Overlay";
import { ProjectDot, selectAgent } from "./Sidebar";
import { followUp } from "../nebula/actions";
import { openReview } from "../nebula/diff";
import { getState, setState, useAppState } from "../nebula/store";
import { threadLabel } from "../nebula/standingNow";
import { relativeTime } from "../nebula/status";
import { AgentDot } from "./StatusDot";
import { commitPrompt, dirtyWorktrees, loadUncommitted, type BranchWork } from "../nebula/uncommitted";
import { Empty } from "./Marks";

/** Every uncommitted file across the checkouts, under the thread that left
 *  it, so nothing a thread finished gets lost. */
export function UncommittedView() {
  const state = useAppState();
  const [work, setWork] = useState<BranchWork[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<Set<string>>(() => new Set());
  const controls = useRef<HTMLDivElement>(null);
  useOverlayKeys(controls);

  // Read again when a dirty checkout's git state moves: a commit, an edit.
  const dirty = dirtyWorktrees(state);
  const key = dirty
    .map(({ worktree, files }) => {
      const g = state.git[worktree.id];
      return `${worktree.id}:${files}:${g && !("error" in g) ? `${g.head}:${g.insertions}:${g.deletions}` : ""}`;
    })
    .join("|");
  useEffect(() => {
    let live = true;
    loadUncommitted(getState())
      .then((w) => live && (setWork(w), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [key]);

  const files = work ? new Set(work.flatMap((w) => w.groups.flatMap((g) => g.files.map((f) => `${w.worktree.id}:${f.file.path}`)))).size : 0;
  const threads = work ? work.reduce((n, w) => n + w.groups.filter((g) => g.agentId).length, 0) : 0;

  return (
    <section className="usage uncommitted" aria-labelledby="uncommitted-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="uncommitted-title" title="Each uncommitted file, under the thread that last changed it.">
            Uncommitted work
          </h1>
          {work && files > 0 && (
            <p className="usage-sub">
              {`${files} ${files === 1 ? "file" : "files"} · ${work.length} ${work.length === 1 ? "branch" : "branches"} · ${threads} ${threads === 1 ? "thread" : "threads"}`}
            </p>
          )}
        </div>
        <div className="usage-controls" ref={controls}>
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>

      {error ? (
        <p className="usage-empty" role="alert">
          Couldn't read the changes: {error}
        </p>
      ) : !work ? (
        <p className="usage-empty">Reading the changes…</p>
      ) : work.length === 0 ? (
        <Empty icon="branch" mark="good" line="Everything is committed. Files a thread changes and hasn't committed show here." />
      ) : (
        <div className="usage-body">
          {work.map(({ worktree, project, groups, error: failed }) => (
            <section key={worktree.id} className="uc-branch" aria-label={`${project?.name ?? ""} ${treeName(worktree)}`}>
              <h2 className="uc-branch-head">
                <ProjectDot project={project} />
                <span>{project?.name}</span>
                <span className="uc-branch-name">{treeName(worktree)}</span>
                {worktree.is_main && <span className="uc-muted">main checkout</span>}
                <button className="link-btn uc-review" onClick={() => openReview(worktree.id)}>
                  Review all
                </button>
              </h2>
              {failed && (
                <p className="uc-muted uc-failed" role="alert">
                  Couldn't read this branch's changes: {failed}
                </p>
              )}
              {groups.map((g) => {
                const agent = g.agentId ? state.agents[g.agentId] : undefined;
                const busy = agent && (agent.status === "running" || agent.status === "needs_feedback");
                const add = g.files.reduce((n, f) => n + f.file.insertions, 0);
                const del = g.files.reduce((n, f) => n + f.file.deletions, 0);
                return (
                  <article key={g.agentId ?? "none"} className="uc-thread">
                    <div className="uc-thread-head">
                      {agent ? <AgentDot agent={agent} /> : <span className="uc-none" aria-hidden />}
                      <h3>{agent ? agent.name : "Not from a thread"}</h3>
                      <span className="uc-muted">
                        {agent
                          ? `${threadLabel(agent)}${agent.archived ? ", archived" : ""}${g.lastEdit ? ` · last change ${relativeTime(g.lastEdit * 1000)}` : ""}`
                          : "Changed by you, another tool, or an agent through the shell"}
                      </span>
                      <span className="uc-stat">
                        {add > 0 && <span className="git-add">+{add}</span>} {del > 0 && <span className="git-del">−{del}</span>}
                      </span>
                    </div>
                    <ul className="uc-files">
                      {g.files.map(({ file, alsoBy }) => (
                        <li key={file.path}>
                          <span className="uc-path" title={file.path}>
                            {file.path}
                          </span>
                          {alsoBy.length > 0 && (
                            <span
                              className="uc-shared"
                              title="More than one thread changed this file; committing it takes all their changes"
                            >
                              also changed by {alsoBy.map((id) => state.agents[id]?.name ?? "another thread").join(", ")}
                            </span>
                          )}
                          {file.insertions > 0 && <span className="git-add">+{file.insertions}</span>}
                          {file.deletions > 0 && <span className="git-del">−{file.deletions}</span>}
                        </li>
                      ))}
                    </ul>
                    <div className="uc-actions">
                      {agent && (
                        <button className="btn btn-sm" onClick={() => selectAgent(agent)}>
                          Open thread
                        </button>
                      )}
                      <button className="btn btn-sm" onClick={() => openReview(worktree.id, agent?.id ?? null)}>
                        Review diff
                      </button>
                      {agent &&
                        (asked.has(agent.id) ? (
                          <span className="uc-done">Asked {agent.name} to commit its changes.</span>
                        ) : busy ? (
                          <span className="uc-muted">
                            {agent.status === "running" ? "Still working; commit when it's done." : "Waiting on you; commit after you answer."}
                          </span>
                        ) : (
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              void followUp(agent, commitPrompt(g.files.map((f) => f.file.path)), { select: false });
                              setAsked((s) => new Set(s).add(agent.id));
                            }}
                          >
                            Ask it to commit
                          </button>
                        ))}
                    </div>
                  </article>
                );
              })}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

/** The sidebar's way in: shown while any checkout has uncommitted changes. */
export function UncommittedEntry() {
  const state = useAppState();
  const dirty = dirtyWorktrees(state);
  if (dirty.length === 0) return null;
  const files = dirty.reduce((n, d) => n + d.files, 0);
  return (
    <button
      className={`side-stat${state.view === "uncommitted" ? " is-on" : ""}${files ? "" : " is-zero"}`}
      onClick={() => setState((s) => ({ view: s.view === "uncommitted" ? "sessions" : "uncommitted" }))}
      title={`Uncommitted: ${files} ${files === 1 ? "file" : "files"} on ${dirty.length} ${dirty.length === 1 ? "branch" : "branches"}. See them by the thread that left them.`}
    >
      <span className="side-stat-top">
        <BranchGlyph />
      </span>
      <span className="side-stat-value">{files}</span>
      <span className="side-stat-label">Uncommitted</span>
    </button>
  );
}

/** A branch forking off: Uncommitted. */
export function BranchGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path d="M5 4.5v7M11 4.5v1.5a3 3 0 0 1-3 3H5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="5" cy="3" r="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="11" cy="3" r="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="5" cy="13" r="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}
