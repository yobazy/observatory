// Two lead lines that look past the cached state (S28). ARCHIVE goes by the
// thread's reply as read when the lead asks, since a reading from when it
// came to rest can predate its last reply landing in the log, and waits on
// a thread you may not have read yet or mean to come back to. REPORT files a
// bug in Observatory with Observatory's own lead, so the user doesn't pass it
// on by hand. The pure part, kept free of the app so its tests run under
// plain Node; leadReportRunner.ts wires it up.
import { readVerdict } from "./verdictLine.ts";
import type { AgentStatus } from "./types";

/** Why a lead's ARCHIVE of a thread is refused, from its latest reply as
 *  read when the ARCHIVE came (null: unreadable), or null when the reply
 *  ends saying ✅ Safe to close. Any thread at rest counts, not only a
 *  finished one: one whose CLI has since exited said it all the same. */
export function archiveRefusal(status: AgentStatus, reply: string | null): string | null {
  if (status === "running" || status === "fresh") return "it's still working";
  if (reply === null) return "couldn't read its last reply on this machine";
  if (readVerdict(reply)?.tone === "done") return null;
  const end = reply.trimEnd().split("\n").pop()?.trim() ?? "";
  if (!end) return "its last reply is empty";
  return `its last reply ends "${end.length > 80 ? `${end.slice(0, 79)}…` : end}", not ✅ Safe to close`;
}

/** How long a thread the lead didn't start sits finished before the lead's
 *  ARCHIVE takes it: time to read its last reply. */
export const ARCHIVE_REST_MS = 30 * 60_000;
/** How long before looking again at a thread that's open in front of you. */
export const ARCHIVE_OPEN_RETRY_MS = 5 * 60_000;

/** What an ARCHIVE of a safe thread goes by besides its reply. */
export interface ArchiveFacts {
  /** The lead started it (a task of its own), so nobody else is reading it. */
  own: boolean;
  /** It's the thread on screen. */
  open: boolean;
  pinned: boolean;
  /** Flagged to follow up, by you. */
  flagged: boolean;
  /** A prompt is queued for it, or a draft sits unsent. */
  queued: boolean;
  draft: boolean;
  /** How long it has sat finished (ms). */
  rested: number;
}

/** Why a lead's ARCHIVE of a thread that said ✅ Safe to close waits, and
 *  how long until it's worth looking again (null: it's yours to close), or
 *  null when it goes now. The same hints the app's own closing keeps a
 *  thread for (autoclose.ts). */
export function archiveHold(f: ArchiveFacts, rest = ARCHIVE_REST_MS): { why: string; retry: number | null } | null {
  if (f.pinned) return { why: "the user pinned it", retry: null };
  if (f.flagged) return { why: "the user flagged it to follow up", retry: null };
  if (f.queued) return { why: "a prompt is queued for it", retry: null };
  if (f.draft) return { why: "the user has an unsent draft in it", retry: null };
  if (f.open) return { why: "the user has it open", retry: ARCHIVE_OPEN_RETRY_MS };
  if (!f.own && f.rested < rest) {
    const mins = Math.max(0, Math.floor(f.rested / 60_000));
    return { why: `it isn't a task you started and it finished ${mins ? `${mins}m` : "under a minute"} ago, so the user may not have read it`, retry: rest - f.rested };
  }
  return null;
}

/** What the lead hears of a held ARCHIVE: why, and that it needn't ask again. */
export function archiveHoldLine(h: { why: string; retry: number | null }): string {
  if (h.retry === null) return `${h.why}: it's theirs to close, don't ARCHIVE it again`;
  return `${h.why}: Observatory archives it in about ${Math.max(1, Math.ceil(h.retry / 60_000))}m if it's still at rest, don't ARCHIVE it again`;
}

/** Observatory's own lead, which a REPORT goes to, and whether it's running. */
export type ReportTo = { agentId: string; running: boolean } | null | undefined;

/** Why a lead's REPORT can't go, or null when it can. Any level may file one. */
export function reportRefusal(leadId: string, to: ReportTo): string | null {
  if (!to) return "Observatory has no lead to report to; tell the user";
  if (to.agentId === leadId) return "you're Observatory's lead: keep it in your notes";
  if (!to.running) return "Observatory's lead isn't running; tell the user";
  return null;
}

/** The line under the lead's reply for a REPORT that went. */
export const reportedLine = (to: string, text: string) => `Reported a bug to ${to}: ${text.length > 80 ? `${text.slice(0, 79)}…` : text}`;
