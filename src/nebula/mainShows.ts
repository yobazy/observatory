// What the main window works out and a thread's window shows. The watchers
// that read screens, hooks and reports (waitWatch.ts, stallWatch.ts,
// limits.ts, programStatusWatch.ts, codexSessionWatch.ts) notify you and
// tell leads, so they run once, in the main window; it sends each thread's
// status as it shows it, with what that's based on, and holds.ts shows those
// in a thread's window. The checkouts' git and pull requests, and the usage,
// go too: a thread's window reads only its own checkout's. Free of the app.
import { nebulaSince } from "./agentsOut.ts";
import type { State } from "./store.ts";
import type { AgentStatus } from "./types";

const PARTS = ["live", "overrides", "stalls", "limits", "quiet", "git", "prs", "usage"] as const;

/** A thread as the main window shows it, against the daemon's
 *  status_changed_at it had then. */
export interface ShownThread {
  status: AgentStatus;
  since: number;
  session: string | null;
}

/** What changed since the last one; the first has it all. */
export interface MainShows {
  threads?: Record<string, ShownThread>;
  parts?: Partial<Pick<State, (typeof PARTS)[number]>>;
}

/** What to send as the state changes: null when nothing has. */
export function changesToSend() {
  let was: Partial<State> = {};
  let said = "";
  return {
    next(s: State): MainShows | null {
      const out: MainShows = {};
      if (s.agents !== was.agents) {
        const threads = Object.fromEntries(
          Object.values(s.agents).map((a): [string, ShownThread] => [a.id, { status: a.status, since: nebulaSince(a), session: a.session_id }]),
        );
        const now = JSON.stringify(threads);
        if (now !== said) out.threads = threads;
        said = now;
      }
      const changed = PARTS.filter((k) => s[k] !== was[k]);
      if (changed.length) out.parts = Object.fromEntries(changed.map((k) => [k, s[k]]));
      was = s;
      return out.threads || out.parts ? out : null;
    },
    /** A window just opened: the next has everything. */
    again() {
      was = {};
      said = "";
    },
  };
}

/** `parts` as a thread's window takes them: it reads its own checkout
 *  (`tree`) itself, and may have it fresher. */
export function takeParts(s: State, parts: NonNullable<MainShows["parts"]>, tree: string | undefined): Partial<State> {
  const out: Partial<State> = { ...parts };
  if (!tree) return out;
  if (parts.git && s.git[tree]) out.git = { ...parts.git, [tree]: s.git[tree] };
  if (parts.prs && s.prs[tree]) out.prs = { ...parts.prs, [tree]: s.prs[tree] };
  return out;
}
