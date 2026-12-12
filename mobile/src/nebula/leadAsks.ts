// Yes or No on a lead's ask (S77), from the phone, as the desktop's chat
// answers one (answerLeadAsk(), leadRunner.ts): Yes merges the PR (found
// among the project's checkouts, merged at the head the phone saw) or
// archives the thread, No does nothing, and the lead hears which in the
// desktop's words (reportLine()). Each ask is answered once; until the lead's
// transcript has the line, the phone remembers it answered, per machine.
import { useSyncExternalStore } from "react";
import type { Agent } from "@shared/nebula/types";
import { askKey, reportLine, type AskAction } from "@shared/nebula/leadActions";
import { conn, errText } from "./client";
import { getApp, liveOf } from "./store";
import { sendToLead } from "./leadOutbox";

let answered: Record<string, ReadonlySet<string>> = {};
const subs = new Set<() => void>();
const NONE: ReadonlySet<string> = new Set();

/** What this phone answered on that machine. */
export const answeredHere = (hostId: string): ReadonlySet<string> => answered[hostId] ?? NONE;

/** Re-render when an answer is given; `hostId`'s set. */
export const useAnsweredHere = (hostId = "") =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => answeredHere(hostId),
    () => answeredHere(hostId),
  );

type GhPr = { kind: string; pr?: { number?: number; headOid?: string; state?: string } };

/** Merge `#number`, opened from one of the project's checkouts. */
async function mergeIn(hostId: string, projectId: string | null, number: number) {
  const { worktrees } = liveOf(getApp(), hostId).world;
  const invoke = <T>(cmd: string, args: Record<string, unknown>) => conn(hostId).invoke<T>(cmd, args);
  for (const w of Object.values(worktrees)) {
    if (w.project_id !== projectId || w.is_main) continue;
    const r = await invoke<GhPr>("gh_pr", { path: w.path }).catch(() => null);
    if (r?.kind === "found" && r.pr?.number === number) {
      if (!r.pr.headOid) throw new Error(`#${number}'s head isn't known yet`);
      await invoke("gh_pr_merge", { path: w.path, number, head: r.pr.headOid });
      return;
    }
  }
  throw new Error(`no PR #${number} in this project`);
}

/** Answer the lead's ask in reply `n` (said at `at`). Resolves with the
 *  line the lead was sent, or null when it was already answered. */
export async function answerLeadAsk(
  hostId: string,
  lead: Agent,
  projectId: string | null,
  n: number,
  at: number,
  ask: AskAction,
  yes: boolean,
): Promise<string | null> {
  const key = askKey(lead.id, n, ask, at);
  if (answeredHere(hostId).has(key)) return null;
  answered = { ...answered, [hostId]: new Set(answeredHere(hostId)).add(key) };
  subs.forEach((f) => f());
  let error: string | undefined;
  if (yes) {
    try {
      if (ask.what === "merge") await mergeIn(hostId, projectId, ask.pr);
      else await conn(hostId).request("ArchiveAgent", { id: ask.agentId });
    } catch (e) {
      error = errText(e);
    }
  }
  const line = reportLine({ kind: "answered", ask, yes, ...(error ? { error } : {}) });
  await sendToLead(hostId, lead, line);
  if (error) throw new Error(error);
  return line;
}
