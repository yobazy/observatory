// Refusals that leave a lead nothing to do: what its line asked for is so
// already, or Observatory does it by itself. With a dozen threads closing,
// a lead's ARCHIVE and REMOVE lines race the app's own clean up (and each
// other), and every lost race used to wake it to say so. These wait with the
// routine lines instead (leadWake.ts). Kept free of the app so its tests run
// under plain Node.
import type { Report } from "./leadActions.ts";

/** What the app knows was there once, so that "no thread has that id" means
 *  gone, not mistyped. Without it, those refusals still wake the lead. */
export interface Knew {
  thread: (agentId: string) => boolean;
  branch: (name: string) => boolean;
}

/** Whether a refusal says the thing is done, gone, or the app's to do. */
export function needsNothing(r: Extract<Report, { kind: "refused" }>, knew?: Knew): boolean {
  const a = r.action;
  const why = r.reason;
  if (a.kind === "archive" || (a.kind === "ask" && a.what === "archive"))
    return (
      why === "that thread is archived" ||
      (why === "no thread has that id" && !!knew?.thread(a.agentId)) ||
      (a.kind === "archive" && /: (?:Observatory archives it in about \d+m if it's still at rest|it's theirs to close), don't ARCHIVE it again$/.test(why))
    );
  if (a.kind === "remove") return /^no worktree (?:on|at) \S+ in this project$/.test(why) && !!knew?.branch(a.branch);
  if (a.kind === "merge" || (a.kind === "ask" && a.what === "merge")) return /^#\d+ is already merged$/.test(why);
  return false;
}

/** The threads and branches a lead's own lines name: what it started,
 *  nudged, archived or removed, and what it was told of. */
export function namedIn(lines: readonly string[]): { threads: Set<string>; branches: Set<string> } {
  const threads = new Set<string>();
  const branches = new Set<string>();
  for (const l of lines) {
    if (!l.startsWith("[observatory] ")) continue;
    const about = l.match(/ on (\S+) \(agent ([\w-]+)\)/);
    const did = l.match(/^\[observatory\] (?:started (\S+) \(agent ([\w-]+)\)|removed the worktree on (\S+)|(?:nudged|archived|sent your answer to|held your (?:nudge|answer) to) ([\w-]+)(?:, not sent: .*)?)$/);
    for (const b of [about?.[1], did?.[1], did?.[3]]) if (b) branches.add(b);
    for (const t of [about?.[2], did?.[2], did?.[4]]) if (t) threads.add(t);
  }
  return { threads, branches };
}
