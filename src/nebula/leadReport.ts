// Two lead lines that look past the cached state (S28). ARCHIVE goes by the
// thread's reply as read when the lead asks, since a reading from when it
// came to rest can predate its last reply landing in the log. REPORT files a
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
