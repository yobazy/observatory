// The PR tab's review comments and failing checks (S91): each open thread
// with its code and comments, Reply and Resolve; each failing check with its
// log's tail, folded until opened; a tick on each, and Send, which hands just
// the ticked ones to the agent on the branch. Bots' threads start unticked.
import { useEffect, useMemo, useState } from "react";
import { flash, useAppState } from "../nebula/store";
import { takerFor } from "../nebula/actions";
import { threadPlace } from "../nebula/prReview";
import { checkKey, defaultPicks, threadKey, threadsSig, type FailedCheck, type PanelThread } from "../nebula/prPanel";
import { readLog, readThreads, replyOn, resolveOne, sendPicked, type LogRead } from "../nebula/prPanelLoad";
import type { PullRequest } from "../nebula/prs";
import type { Worktree } from "../nebula/types";
import { Md, Where } from "./reader/Md";
import { openLink } from "./Run";
import "../prpanel.css";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "2 comments", "1 check", or nothing for none. */
const count = (n: number, what: string) => (n ? `${n} ${what}${n === 1 ? "" : "s"}` : "");

/** A comment's age, short: "5m", "3h", "2d". */
function age(at: string, now: number): string {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return "";
  const min = Math.max(0, Math.round((now - t) / 60_000));
  return min < 60 ? `${min}m` : min < 48 * 60 ? `${Math.round(min / 60)}h` : `${Math.round(min / 1440)}d`;
}

/** Keyed by the PR's head commit (InspectorTabs.tsx), so ticks start over
 *  once the agent pushes. */
export function PrPanel({ worktree, pr, branch }: { worktree: Worktree; pr: PullRequest; branch: string }) {
  const state = useAppState();
  const checks = pr.failedChecks;
  const polled = pr.threads?.length ?? 0;
  const sig = threadsSig(pr.threads);
  const [threads, setThreads] = useState<PanelThread[] | null>(polled ? null : []);
  const [error, setError] = useState<string | null>(null);
  // Only what you changed is kept; everything else follows defaultPicks, so
  // a thread that turns up later starts the way the rest did.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!polled) return setThreads([]);
    let live = true;
    readThreads(worktree, pr).then(
      (t) => {
        if (!live) return;
        setThreads(t);
        setError(null);
      },
      (e) => live && setError(errText(e)),
    );
    return () => {
      live = false;
    };
    // The read is cached per head and threads; these are what it depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worktree.path, pr.url, pr.headOid, sig, polled]);

  const defaults = useMemo(() => defaultPicks(threads ?? [], checks), [threads, checks]);
  const ticked = (key: string) => ticks[key] ?? defaults.has(key);
  const toggle = (key: string) => setTicks((t) => ({ ...t, [key]: !ticked(key) }));
  const sendThreads = (threads ?? []).filter((t) => ticked(threadKey(t)));
  const sendChecks = checks.filter((c) => ticked(checkKey(c)));
  const n = sendThreads.length + sendChecks.length;
  if (!polled && !checks.length) return null;

  const taker = takerFor(state, worktree.id);
  const to =
    taker.kind === "busy" ? `${taker.agent.name} is mid-turn: it's queued until it finishes` : taker.kind === "agent" ? `Ask ${taker.agent.name}` : "Start an agent";
  const send = async () => {
    setBusy(true);
    try {
      flash(await sendPicked(worktree, pr, branch, sendThreads, sendChecks));
    } catch (e) {
      flash(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="prp" aria-label="Review comments and failing checks">
      {polled > 0 && (
        <>
          <h4 className="prp-head">
            Review comments <span className="prp-count">{polled}</span>
          </h4>
          {error ? (
            <p className="insp-empty">Couldn't read them: {error}</p>
          ) : !threads ? (
            <p className="insp-empty">Reading the threads…</p>
          ) : (
            <ul className="prp-list">
              {threads.map((t) => (
                <ThreadItem key={t.id} worktree={worktree} pr={pr} thread={t} ticked={ticked(threadKey(t))} onTick={() => toggle(threadKey(t))} />
              ))}
            </ul>
          )}
        </>
      )}
      {checks.length > 0 && (
        <>
          <h4 className="prp-head">
            Failing checks <span className="prp-count">{checks.length}</span>
          </h4>
          <ul className="prp-list">
            {checks.map((c) => (
              <CheckItem key={c.name + c.url} worktree={worktree} pr={pr} check={c} ticked={ticked(checkKey(c))} onTick={() => toggle(checkKey(c))} />
            ))}
          </ul>
        </>
      )}
      <footer className="prp-send">
        <span className="git-muted">
          {n ? [count(sendThreads.length, "comment"), count(sendChecks.length, "check")].filter(Boolean).join(" · ") : "Tick what the agent should work on"}
        </span>
        <button
          className="btn btn-sm btn-primary"
          disabled={busy || n === 0}
          onClick={() => void send()}
          title={`${to} to work through the ticked comments and checks on ${branch}`}
        >
          {busy ? "Sending…" : `Send ${n} to the agent`}
        </button>
      </footer>
    </section>
  );
}

function ThreadItem({ worktree, pr, thread, ticked, onTick }: { worktree: Worktree; pr: PullRequest; thread: PanelThread; ticked: boolean; onTick: () => void }) {
  const [replying, setReplying] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"reply" | "resolve" | null>(null);
  const now = Date.now();
  const first = thread.comments[0];
  // Files are named in this checkout, "#75" is a PR beside this one, and nothing here can be run.
  const where = useMemo(() => ({ from: "", root: worktree.path, prUrl: pr.url, turnEndedAt: null, run: false }), [worktree.path, pr.url]);
  const act = async (what: "reply" | "resolve") => {
    setBusy(what);
    try {
      if (what === "reply") {
        await replyOn(worktree, pr, thread, draft);
        setDraft("");
        setReplying(false);
      } else {
        await resolveOne(worktree, pr, thread);
        flash(`Resolved ${threadPlace(thread)}`);
      }
    } catch (e) {
      flash(errText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <li className={`prp-item${thread.bot ? " is-bot" : ""}${ticked ? "" : " is-off"}`}>
      <label className="prp-row">
        <input type="checkbox" checked={ticked} onChange={onTick} aria-label={`Send ${threadPlace(thread)} to the agent`} />
        <span className="prp-place">{threadPlace(thread)}</span>
        {thread.outdated && (
          <span className="prp-tag" title="The lines it was left on have changed since">
            outdated
          </span>
        )}
      </label>
      {thread.hunk.length > 0 && (
        <pre className="prp-hunk" aria-label="The code it was left on">
          {thread.hunk.map((l, i) => (
            <span key={i} className={l.startsWith("+") ? "is-add" : l.startsWith("-") ? "is-del" : undefined}>
              {l}
            </span>
          ))}
        </pre>
      )}
      <Where.Provider value={where}>
        <ol className="prp-comments">
          {thread.comments.map((c, i) => (
            <li key={i}>
              <p className="prp-by">
                <span className="prp-author">@{c.author}</span>
                {c.bot && <span className="prp-tag is-bot">bot</span>}
                <span className="prp-age">{age(c.at, now)}</span>
              </p>
              <Body text={c.body} />
            </li>
          ))}
        </ol>
      </Where.Provider>
      {replying ? (
        <form
          className="prp-reply"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) void act("reply");
          }}
        >
          <textarea
            className="prp-reply-box" data-composer
            value={draft}
            autoFocus
            rows={3}
            placeholder="Reply on GitHub as you"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && draft.trim()) {
                e.preventDefault();
                void act("reply");
              } else if (e.key === "Escape") {
                e.stopPropagation();
                setReplying(false);
              }
            }}
          />
          <span className="prp-actions">
            <button type="button" className="btn btn-sm" onClick={() => setReplying(false)} disabled={!!busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-sm btn-primary" disabled={!!busy || !draft.trim()} title="Post it on GitHub (⌘↩)">
              {busy === "reply" ? "Replying…" : "Reply"}
            </button>
          </span>
        </form>
      ) : (
        <span className="prp-actions">
          <button className="link-btn" onClick={() => setReplying(true)} disabled={!!busy} title="Reply on this thread on GitHub, as you">
            Reply
          </button>
          <button className="link-btn" onClick={() => void act("resolve")} disabled={!!busy} title="Mark this thread resolved on GitHub">
            {busy === "resolve" ? "Resolving…" : "Resolve"}
          </button>
          {first?.url && (
            <button className="link-btn" onClick={() => void openLink(first.url)} title="Open this thread on GitHub">
              View ↗
            </button>
          )}
        </span>
      )}
    </li>
  );
}

/** A comment's Markdown, as the Read view shows a reply's; a long one (a review bot's report) folded
 *  to its start until you ask for the rest. */
function Body({ text }: { text: string }) {
  const long = text.length > 480 || text.split("\n").length > 10;
  const [all, setAll] = useState(false);
  return (
    <>
      <Md text={text.trim() || "(no text)"} className={`prp-body${long && !all ? " is-folded" : ""}`} stranger />
      {long && (
        <button className="link-btn prp-more" onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

function CheckItem({ worktree, pr, check, ticked, onTick }: { worktree: Worktree; pr: PullRequest; check: FailedCheck; ticked: boolean; onTick: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={`prp-item${ticked ? "" : " is-off"}`}>
      <span className="prp-row">
        <input type="checkbox" checked={ticked} onChange={onTick} aria-label={`Send the ${check.name} check to the agent`} />
        <span className="prp-check">
          <span className="insp-fact-dot" aria-hidden />
          {check.name}
        </span>
        <button className="link-btn" onClick={() => setOpen(!open)} aria-expanded={open} title="The last 80 lines of its failed steps' log">
          {open ? "Hide log" : "Show log"}
        </button>
        {check.url && (
          <button className="link-btn" onClick={() => void openLink(check.url)} title={check.url}>
            ↗
          </button>
        )}
      </span>
      {open && <LogTail worktree={worktree} pr={pr} check={check} />}
    </li>
  );
}

function LogTail({ worktree, pr, check }: { worktree: Worktree; pr: PullRequest; check: FailedCheck }) {
  const [log, setLog] = useState<LogRead | { kind: "loading" } | { kind: "error"; error: string }>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    readLog(worktree, pr, check).then(
      (l) => live && setLog(l),
      (e) => live && setLog({ kind: "error", error: errText(e) }),
    );
    return () => {
      live = false;
    };
    // Cached per head and check, so a re-poll of the PR doesn't read it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worktree.path, pr.headOid, check.name, check.url]);
  if (log.kind === "loading") return <p className="insp-empty">Reading the log…</p>;
  if (log.kind === "error") return <p className="insp-empty">Couldn't read the log: {log.error}</p>;
  if (log.kind === "none") return <p className="insp-empty">No log here: {log.why}.</p>;
  return (
    <pre
      className="prp-log"
      tabIndex={0}
      aria-label={`The last ${log.lines.length} lines of ${check.name}'s log`}
      ref={(el) => {
        // The end of a log is where it failed.
        if (el && !el.dataset.seen) {
          el.dataset.seen = "1";
          el.scrollTop = el.scrollHeight;
        }
      }}
    >
      {log.lines.map((l, i) => (
        <span key={i} className={/^\s*(Error|error)\b|\bFAIL|✘|\bfailed\b/.test(l) ? "is-err" : undefined}>
          {l}
          {"\n"}
        </span>
      ))}
    </pre>
  );
}
