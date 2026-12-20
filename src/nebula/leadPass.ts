// The top lead passing work on (S28): its PASS lines go to the lead of the
// project they name, as a line the project lead reads like any other. Kept
// out of leadActions.ts, which re-exports it, and free of the app so its
// tests run under plain Node.
import { LINE_PREFIX } from "./lead.ts";
import { levelName, type LeadLevel } from "./leadLevel.ts";
import type { LeadAction, Report } from "./leadActions.ts";

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A project lead the top lead may pass work to. */
export interface PassTarget {
  /** The project's name, as the top lead's roster names it. */
  project: string;
  agentId: string;
  /** Running, not archived or gone. */
  running: boolean;
  level: LeadLevel;
}

/** What a project's lead is sent for a PASS. */
export const passLine = (brief: string) => `${LINE_PREFIX}from the top lead: ${oneLine(brief)}`;

/** Whether a PASS may go, and to whom: a project with a running lead above
 *  Watch (at Suggest it fills in the task for you; above, it starts it). Projects are matched by name, ignoring case. */
export function decidePass(a: Extract<LeadAction, { kind: "pass" }>, targets: readonly PassTarget[]): { ok: true; target: PassTarget } | { ok: false; reason: string } {
  const want = a.project.trim().toLowerCase();
  const t = targets.find((x) => x.project.trim().toLowerCase() === want);
  if (!t || !t.running) return { ok: false, reason: `${a.project} has no running lead` };
  if (t.level < 2) return { ok: false, reason: `Lead ${t.project} is at ${levelName(t.level)} (1), so it takes no work` };
  return { ok: true, target: t };
}

/** The top lead's reply: its PASS lines forwarded through `forward`
 *  (enqueue(), batched with the project lead's other lines); any other
 *  action line refused. The reports go back to the top lead. */
export async function runPasses(
  actions: LeadAction[],
  targets: readonly PassTarget[],
  forward: (agentId: string, line: string) => Promise<unknown>,
): Promise<Report[]> {
  const out: Report[] = [];
  for (const a of actions) {
    if (a.kind !== "pass") {
      out.push({ kind: "refused", action: a, reason: a.kind === "unread" ? a.why : "the top lead acts only through project leads" });
      continue;
    }
    const d = decidePass(a, targets);
    if (!d.ok) {
      out.push({ kind: "refused", action: a, reason: d.reason });
      continue;
    }
    try {
      await forward(d.target.agentId, passLine(a.brief));
      out.push({ kind: "passed", project: d.target.project });
    } catch (e) {
      out.push({ kind: "refused", action: a, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
