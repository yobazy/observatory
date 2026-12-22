// Which machine a Settings row covers, for the rows where that isn't
// "everything you see in this app". With one machine there's nothing to
// say; with another one listed (Settings › Machines), these rows get a small
// tag after their name, so a switch turned on here isn't taken to cover pc's
// threads too. Rows that show each machine themselves (Index my
// conversations, Clean up merged worktrees) and a project's own page aren't
// here. Kept free of the app so its tests run under plain Node.

/** `here`: only this machine does it. Another machine's threads, worktrees
 *  and projects go without, whatever this says.
 *  `own`: every machine does it, each by its own value. This row is this
 *  machine's; another's is set there (or from the phone, which reaches each). */
export type Where = "here" | "own";

export const WHERE: Record<string, Where> = {
  // nebula's own settings: Settings writes this machine's config.json, and each machine's daemon reads its own.
  session_idle_timeout: "own",
  prewarm_agents: "own",
  prewarm_sessions: "own",
  preset_text: "own",
  // The app passes this machine's to the tasks it starts anywhere; a task another machine starts takes that machine's (serve/spawn.rs).
  worktree_base_branch: "own",
  delete_empty_worktree: "own",
  // The policy removes worktrees on this machine only (cleanupRunner.ts gitKeeps).
  cleanup: "here",
  // A draft runs in the checkout, on its machine, with that machine's command (drafting.rs draft_text).
  "draft-command": "own",
  // The hooks go into the worktrees found on this disk (status_hooks.rs); a server only reads what they report.
  "status-hooks": "here",
  "agent-cli-check": "here",
  // Kept by each machine, and done by its own app or server (health/store.rs).
  "idle-compaction": "own",
  "auto-continue": "own",
  // The reviewer reads the checkout through a command other machines' servers don't answer (reviewRunner.ts).
  "review-on": "here",
  // launchd's jobs on this machine.
  "automation-labels": "here",
  "projects-folder": "here",
  // Another machine's projects follow that machine's own default (machineLevel.ts levelThere).
  "permissions-default": "own",
  // Each machine syncs by its own switch (sync/store.rs).
  "main-sync-default": "own",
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
