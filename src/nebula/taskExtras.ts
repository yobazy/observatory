// New task's extras, taken from Orca's new-workspace composer: a name and a
// note for what's started, a draft kept when the dialog closes unstarted,
// and the thread already working on a linked issue, so it isn't started
// twice. Kept free of the app so its tests run under plain Node.
import type { Agent } from "./types";
import { shellQuote } from "./drafts.ts";

const DRAFT_KEY = "observatory.taskDrafts";
/** Drafts kept, newest last: one per project. */
const MAX_DRAFTS = 20;

type Drafts = Record<string, { text: string; at: number }>;

function readDrafts(store: Pick<Storage, "getItem">): Drafts {
  try {
    const v = JSON.parse(store.getItem(DRAFT_KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** Keep what was typed in New task for `projectId`, or forget it (empty). */
export function keepDraft(projectId: string, text: string, store: Pick<Storage, "getItem" | "setItem"> = localStorage, now = Date.now()) {
  const drafts = readDrafts(store);
  delete drafts[projectId];
  if (text.trim()) drafts[projectId] = { text, at: now };
  const kept = Object.entries(drafts)
    .sort((a, b) => a[1].at - b[1].at)
    .slice(-MAX_DRAFTS);
  try {
    store.setItem(DRAFT_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Losing a draft only means typing it again.
  }
}

/** The task left unstarted in `projectId`, if any. */
export function draftFor(projectId: string, store: Pick<Storage, "getItem"> = localStorage): string {
  return readDrafts(store)[projectId]?.text ?? "";
}

/** The live (not archived) thread already on this issue or pull request. */
export function threadOnIssue(agents: Record<string, Agent>, url: string | null | undefined): Agent | null {
  const norm = (u: string) => u.trim().replace(/\/+$/, "");
  if (!url?.trim()) return null;
  return Object.values(agents).find((a) => !a.archived && !!a.issue_url && norm(a.issue_url) === norm(url)) ?? null;
}

/** Dropped files' paths added to a task, quoted for a shell, after a space. */
export function withDropped(task: string, paths: string[]): string {
  const add = paths.map(shellQuote).join(" ");
  if (!add) return task;
  return task && !/\s$/.test(task) ? `${task} ${add}` : `${task}${add}`;
}
