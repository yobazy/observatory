// The browser preview's Search conversations: the demo threads' own turns
// (mock.ts), plus one conversation nebula didn't start, searched the way
// convo_search.rs searches real logs, and an index that takes a few seconds.
import type { State } from "./store";
import type { ConvoFound, ConvoHit, IndexStatus, ScopeArgs } from "./convoSearch";

const OUTSIDE: ConvoHit[] = [
  {
    source: "claude",
    session: "7f3c2a90-1d4e-4b8a-9c61-2e5d8f0a7b13",
    cwd: "/Users/dev/code/storefront/scripts",
    at: Math.floor(Date.now() / 1000) - 86_400 * 9,
    role: "you",
    before: "",
    matched: "",
    after: "",
    firstPrompt:
      "Write a script that checks every product page for a missing slug or a broken image, and prints the ones that fail.\n\nRun it against the staging catalog only.",
  },
];
const OUTSIDE_SAID = [
  "Write a script that checks every product page for a missing slug or a broken image, and prints the ones that fail.",
  "The script is in scripts/check-pages.ts. It found 3 product pages whose slug was empty and 1 with a broken image.",
];

function cut(text: string, query: string): Pick<ConvoHit, "before" | "matched" | "after"> | null {
  const one = text.replace(/\s+/g, " ").trim();
  const at = one.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return null;
  const before = one.slice(0, at);
  const end = at + query.length;
  const rest = one.slice(end);
  return {
    before: before.length > 48 ? `…${before.slice(-48).replace(/^\S*\s/, "")}` : before,
    matched: one.slice(at, end),
    after: rest.length > 160 ? `${rest.slice(0, 160).replace(/\s\S*$/, "")}…` : rest,
  };
}

const TOTAL = 412;
const BUILD_MS = 6_000;
/** When each machine's made-up index was turned on. */
const since: Record<string, number> = {};

export function demoIndex(machine: string | null, set?: boolean): IndexStatus {
  const key = machine ?? "";
  if (set === true) since[key] ??= Date.now();
  if (set === false) delete since[key];
  if (!since[key]) return { on: false, building: false, done: 0, total: 0, conversations: 0, messages: 0, bytes: 0, error: null };
  const done = Math.min(TOTAL, Math.round(((Date.now() - since[key]) / BUILD_MS) * TOTAL));
  return { on: true, building: done < TOTAL, done, total: TOTAL, conversations: done, messages: done * 31, bytes: done * 92_000, error: null };
}

export async function demoConvoSearch(s: State, query: string, args: ScopeArgs, machine: string | null): Promise<ConvoFound> {
  const { mockTranscript } = await import("./mock");
  const q = query.trim();
  const hits: ConvoHit[] = [];
  const all = !args.sessions && !args.cwds;
  const inScope = (session: string, cwd: string) =>
    all || args.sessions?.includes(session) || args.cwds?.some((d) => cwd === d || cwd.startsWith(`${d}/`));
  let logs = 0;
  for (const a of Object.values(s.agents)) {
    const cwd = s.worktrees[a.worktree_id]?.path ?? "";
    if ((s.machineOf[a.id] ?? null) !== machine) continue;
    if (!a.session_id || !inScope(a.session_id, cwd)) continue;
    logs++;
    const entries = mockTranscript(s, a.id)?.entries ?? [];
    const first = entries.find((e) => e.kind === "you")?.text ?? null;
    let n = 0;
    for (const e of entries) {
      if ((e.kind !== "you" && e.kind !== "claude") || n >= 3) continue;
      const c = cut(e.text, q);
      if (!c) continue;
      n++;
      hits.push({ source: a.kind === "codex" ? "codex" : "claude", session: a.session_id, cwd, at: e.at, role: e.kind === "you" ? "you" : "agent", firstPrompt: first, ...c });
    }
  }
  for (const o of OUTSIDE) {
    if (machine || !inScope(o.session, o.cwd)) continue;
    logs++;
    OUTSIDE_SAID.forEach((text, i) => {
      const c = cut(text, q);
      if (c) hits.push({ ...o, role: i ? "agent" : "you", at: o.at + i * 60, ...c });
    });
  }
  hits.sort((a, b) => b.at - a.at);
  return { hits: hits.slice(0, 60), searched: logs, logs, more: hits.length > 60, timedOut: false, stale: false, indexed: demoIndex(machine).on, ms: 3 };
}
