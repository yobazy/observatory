// Which machine a Settings row covers, for the rows where that isn't
// "everything you see in this app". With one machine there's nothing to
// say; with another one listed (Settings › Machines), these rows get a small
// tag after their name, so a switch turned on here isn't taken to cover pc's
// threads too. Rows that show each machine themselves (Index my
// conversations, Clean up merged worktrees) and a project's own page aren't
// here. Kept free of the app so its tests run under plain Node.

/** `here`: it acts on this machine's threads, worktrees and projects only,
 *  and another machine's are left as that machine has them.
 *  `own`: the value is this machine's, and another machine's threads go by
 *  that machine's own. */
export type Where = "here" | "own";

export const WHERE: Record<string, Where> = {
  // nebula's own settings: Settings writes this machine's config.json, which its daemon reads.
  session_idle_timeout: "here",
  prewarm_agents: "here",
  prewarm_sessions: "here",
  delete_empty_worktree: "here",
  // The policy removes worktrees on this machine only (cleanupRunner.ts gitKeeps).
  cleanup: "here",
  // A draft runs in the checkout, on its machine, with that machine's command (serve's draft_text).
  "draft-command": "own",
  // The hooks go into the worktrees found on this disk (status_hooks.rs).
  "status-hooks": "here",
  "agent-cli-check": "here",
  // Kept by each machine (health/store.rs); this app flips this one's.
  "idle-compaction": "here",
  "auto-continue": "here",
  // The reviewer reads the checkout through a command other machines' servers don't answer (reviewRunner.ts).
  "review-on": "here",
  // launchd's jobs on this machine.
  "automation-labels": "here",
  "projects-folder": "here",
  // Another machine's projects keep the level that machine holds (permissionsRunner.ts, machineLevel.ts).
  "permissions-default": "here",
  // The switch is the machine's (sync/store.rs).
  "main-sync-default": "here",
};

/** What a row's tag says, or null when it has none or there's only this
 *  machine. `here` is this machine's name as Settings calls it ("This Mac");
 *  `others` the machines listed besides it. */
export function whereLabel(id: string, here: string, others: readonly string[]): string | null {
  const where = WHERE[id];
  if (!where || !others.length) return null;
  if (where === "here") return `${here} only`;
  return others.length === 1 ? `${others[0]} has its own` : "Each machine has its own";
}
