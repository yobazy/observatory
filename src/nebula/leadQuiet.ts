// Refusals that leave a lead nothing to do: what its line asked for is so
// already, or Observatory does it by itself. With a dozen threads closing,
// a lead's ARCHIVE and REMOVE lines race the app's own clean up (and each
// other), and every lost race used to wake it to say so. These wait with the
// routine lines instead (leadWake.ts). Kept free of the app so its tests run
// under plain Node.
import type { Report } from "./leadActions.ts";

/** Whether a refusal says the thing is done, gone, or the app's to do. */
export function needsNothing(r: Extract<Report, { kind: "refused" }>): boolean {
  const a = r.action;
  const why = r.reason;
  if (a.kind === "archive" || (a.kind === "ask" && a.what === "archive"))
    return why === "that thread is archived" || why === "no thread has that id" || (a.kind === "archive" && /: (?:Observatory archives it in about \d+m if it's still at rest|it's theirs to close), don't ARCHIVE it again$/.test(why));
  if (a.kind === "remove") return /^no worktree (?:on|at) \S+ in this project$/.test(why);
  if (a.kind === "merge" || (a.kind === "ask" && a.what === "merge")) return /^#\d+ is already merged$/.test(why);
  return false;
}
