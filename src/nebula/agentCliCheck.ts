// Agent CLI updates, the parts without the app: what agent_cli.rs reports,
// which updates to offer, and the words the card says. The store and the
// timer are in agentCli.ts; the card is AgentCliUpdate.tsx. Kept apart from
// the app's own updater (updates.ts): that one installs Observatory, this
// one only offers to run each CLI's own update command.

/** One installed agent CLI, as agent_cli.rs's `agent_cli_versions` reports it. */
export interface CliVersion {
  id: string;
  name: string;
  installed: string;
  /** The newest release, or null when it couldn't be looked up. */
  latest: string | null;
  /** `latest` is newer than `installed`. */
  newer: boolean;
  /** The update command, as you'd type it. */
  command: string;
  /** The app runs it; false: it's shown for you to run. */
  runnable: boolean;
  how: "npm" | "pnpm" | "bun" | "brew" | "own" | "manual";
  error: string | null;
}

/** What `agent_cli_update` returns. */
export interface CliUpdated {
  ok: boolean;
  command: string;
  output: string;
  version: string | null;
}

/** An update you started, while it runs and after. */
export type CliRun =
  | { kind: "running"; line: string | null }
  | { kind: "done"; version: string }
  | { kind: "failed"; command: string; output: string };

/** About 15s after launch, so it doesn't add to the app's start, then daily. */
export const FIRST_CHECK_MS = 15_000;
export const CHECK_EVERY_MS = 24 * 60 * 60_000;

/** An offer is one release of one CLI: closing the card hides that release
 *  until a newer one comes out. */
export function offerKey(c: Pick<CliVersion, "id" | "latest">): string {
  return `${c.id}@${c.latest ?? ""}`;
}

/** The CLIs the card shows: each with a newer release you haven't waved
 *  off, and each with an update running, failed or just done. */
export function cardRows(clis: CliVersion[], runs: Record<string, CliRun>, dismissed: ReadonlySet<string>): CliVersion[] {
  return clis.filter((c) => runs[c.id] || (c.newer && c.latest && !dismissed.has(offerKey(c))));
}

/** "Claude Code 2.1.341 is out (you have 2.1.340)". */
export function offerLine(c: CliVersion): string {
  return `${c.name} ${c.latest} is out (you have ${c.installed})`;
}

/** How far along the update's latest line says it is ("Downloading 45.2%"),
 *  or null: most updaters name their steps and never give a percentage. */
export function linePercent(line: string | null): number | null {
  const last = [...(line ?? "").matchAll(/(?<![\d.])(\d{1,3}(?:\.\d+)?) ?%/g)].at(-1);
  const percent = last ? Number(last[1]) : null;
  return percent != null && percent <= 100 ? percent : null;
}

/** The line a CLI gets in Settings after a check. */
export function statusLine(c: CliVersion): string {
  if (c.newer && c.latest) return `${c.installed} · ${c.latest} is out`;
  if (c.latest) return `${c.installed} · up to date`;
  return `${c.installed} · couldn't look up the latest${c.error ? ` (${c.error})` : ""}`;
}

/** How it was installed, for the hint under an offer. */
export function howLabel(how: CliVersion["how"]): string {
  return how === "own"
    ? "its own updater"
    : how === "brew"
      ? "Homebrew"
      : how === "manual"
        ? "a command you run"
        : how;
}

/** A run's result as a run state: a clean exit that didn't move the version
 *  is a failure, and agent_cli.rs already says so in the output. */
export function runResult(r: CliUpdated, name: string): CliRun {
  if (r.ok && r.version) return { kind: "done", version: r.version };
  return { kind: "failed", command: r.command, output: r.output.trim() || `${name}'s update printed nothing.` };
}

/** The checked list with a finished update's new version in place, so the
 *  offer goes without waiting for the next check. */
export function afterUpdate(clis: CliVersion[], id: string, version: string): CliVersion[] {
  return clis.map((c) => (c.id === id ? { ...c, installed: version, newer: false } : c));
}
