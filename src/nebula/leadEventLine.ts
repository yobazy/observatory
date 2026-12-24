// The line each of a lead's events makes (lead.ts eventLine()), filled in from
// the store: the thread's title and branch, its PR, and what it needs or did.
import { invoke } from "@tauri-apps/api/core";
import { worktreeName } from "./branches";
import { stalledWhy } from "./deskLeft";
import { isPreview } from "./client";
import { eventLine, eventNeed, type LeadEvent } from "./lead";
import { ownWords } from "./leadDigest";
import { failedCount, loadReviews } from "./review";
import { getState, type State } from "./store";
import { loadStuck } from "./stuck";
import { loadTriage } from "./triage";
import { summarize, type Turn } from "./turnsummary";
import type { Agent } from "./types";

/** What a thread's latest turn did, in a few words. */
async function turnSummary(a: Agent): Promise<string> {
  if (!a.session_id || (a.kind !== "claude" && a.kind !== "codex")) return "";
  const st = getState();
  const turn = isPreview()
    ? (await import("./mock")).mockTurn(st, a.id)
    : await invoke<Turn | null>("thread_turn", { session: a.session_id, kind: a.kind }).catch(() => null);
  if (!turn) return "";
  return summarize(turn, st.worktrees[a.worktree_id]?.path ?? "", a.status === "needs_feedback")
    .headline.map((p) => p.text)
    .join(" · ");
}

/** An event as its lead reads it, or null for a thread that's gone. */
export async function lineFor(e: LeadEvent): Promise<string | null> {
  const s = getState();
  const a = s.agents[e.threadId];
  if (!a) return null;
  const raised = loadStuck()[a.id]?.raised;
  const record = loadTriage()[a.id];
  const fresh = record?.key.startsWith(`${a.status}|${a.status_changed_at}|`);
  const rev = loadReviews()[a.id];
  const failed =
    raised?.reason ??
    (rev?.state === "failed" ? [failedCount(rev.failures.length), rev.failures[0]].filter(Boolean).join(": ") : null);
  const summary = fresh || (e.kind === "failed" && failed) || e.kind === "CI failed" || e.kind === "CI passed" || e.kind === "stalled" ? "" : await turnSummary(a).catch(() => "");
  const found = s.prs[a.worktree_id];
  const url = found?.kind === "found" && found.pr.number === e.pr ? found.pr.url : undefined;
  return eventLine({
    kind: e.kind,
    title: a.name,
    branch: (() => {
      const wt = s.worktrees[a.worktree_id];
      return wt ? worktreeName(wt) : "?";
    })(),
    agentId: a.id,
    // A CI failure is about its checks, by name.
    need:
      e.kind === "CI failed"
        ? (e.failing ?? []).join(", ") || "a check"
        : e.kind === "CI passed"
          ? "every check passed"
          : e.kind === "stalled"
            ? stalledWhy(s.worktrees[a.worktree_id]?.is_main ? null : s.git[a.worktree_id], found).replace(/^C/, "c") + (s.machineOf[a.id] ? `, on ${s.machineOf[a.id]}` : "")
            : ownWords(eventNeed(e.kind, a, record, failed, summary)),
    pr: e.kind === "PR opened" ? openPr(found) : e.pr !== undefined ? { number: e.pr, url } : null,
  });
}

/** The PR a worktree's lookup found, for its `PR opened` line. */
function openPr(p: State["prs"][string] | undefined): { number: number; url: string } | null {
  return p?.kind === "found" ? { number: p.pr.number, url: p.pr.url } : null;
}
