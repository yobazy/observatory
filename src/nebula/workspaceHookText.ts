// What the notice says after a worktree script runs (workspaceHooks.ts).
// Kept free of the app so its tests run under plain Node.

export interface HookRun {
  ok: boolean;
  code: number | null;
  timed_out: boolean;
  log: string;
  tail: string;
}

/** The last line of a script's output that says something, for a notice. */
export function lastWords(tail: string): string {
  const lines = tail
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^\[(exit \d+|stopped.*)\]$/.test(l));
  const l = lines[lines.length - 1] ?? "";
  return l.length > 120 ? `${l.slice(0, 119)}…` : l;
}

/** What the notice says about a run. */
export function hookNotice(kind: "setup" | "archive", branch: string, r: HookRun): string {
  const what = kind === "setup" ? "Setup" : "The archive script";
  if (r.ok) return `${what} ran in ${branch}`;
  const why = r.timed_out ? "it ran past 2 minutes" : r.code === null ? "it was stopped" : `it exited with ${r.code}`;
  const said = lastWords(r.tail);
  return `${what} failed in ${branch}: ${why}${said ? ` (${said})` : ""}. Log: ${r.log}`;
}
