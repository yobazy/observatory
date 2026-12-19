// The browser preview's permission log (PermissionLog.tsx): one decision of
// each kind, for the storefront project.
import type { PermissionDecision } from "./permissions";

const ROWS: Pick<PermissionDecision, "call" | "verdict" | "by" | "reason" | "ms">[] = [
  { call: "rm -rf src/cart/legacy", verdict: "allow", by: "lead", reason: "committed on main, and the task replaces it", ms: 12_400 },
  { call: "git reset --hard HEAD~2", verdict: "deny", by: "lead", reason: "two unpushed commits would be lost; push or branch first", ms: 9_800 },
  { call: "dropdb storefront_dev", verdict: "ask", by: "lead", reason: "can't tell if the seed script still works", ms: 14_100 },
  { call: "rm -rf notes", verdict: "ask", by: "lead-failed", reason: "the lead is busy", ms: 3_900 },
  { call: "rm .env.local", verdict: "ask", by: "rule", reason: "not a lead's: .env.local looks like a key or sign-in", ms: 3_600 },
  { call: "npm test", verdict: "allow", by: "judge", reason: "runs the project's tests", ms: 2_900 },
];

export function mockDecisions(root: string): PermissionDecision[] {
  if (!root.endsWith("/storefront")) return [];
  const now = Date.now();
  return ROWS.map((r, i) => ({ ...r, at: now - (i * 11 + 2) * 60_000, project: root, cwd: root, agent: "a2", session: "s", tool: "Bash" }));
}
