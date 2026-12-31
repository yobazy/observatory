// The inspector's Plan and Details tabs (InspectorThread.tsx): the thread's
// latest todo list, and what it runs with: model, effort, permissions, when
// it started, how many turns, and its MCP servers as its log last said them
// (transcript_mcp.rs). Kept free of the app so its tests run under plain Node.
import type { Entry } from "./transcript.ts";
import { replayPlans, runPlan, type Plans, type Todo } from "./readerTodos.ts";
import { ago } from "./mainSync.ts";

export type McpState = "connected" | "connecting" | "failed" | "needs-auth";

/** One MCP server as the log last said it. */
export interface TMcpServer {
  /** As the CLI names it: "claude.ai Gmail", "github". */
  name: string;
  state: McpState;
  /** How many of its tools the thread could call. */
  tools: number;
}

/** A thread's MCP servers, sent with each read of its log. */
export interface TMcp {
  servers: TMcpServer[];
  /** When the log last said anything of them, Unix ms. */
  at: number;
}

/** The thread's latest todo list, done or not, from any turn: what the
 *  Plan tab shows. `current` while no message of yours has come after it. */
export interface ThreadPlan {
  list: Todo[];
  /** When the step that left it so ran, Unix seconds. */
  at: number;
  current: boolean;
}

export function threadPlan(entries: Entry[], plans: Plans = replayPlans(entries)): ThreadPlan | null {
  let current = true;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].kind === "you") current = false;
    const run = runPlan(entries[i], plans);
    if (run) return { list: run.list, at: entries[i].at, current };
  }
  return null;
}

const MCP_WORD: Record<McpState, string> = {
  failed: "Failed",
  "needs-auth": "Needs sign-in",
  connecting: "Connecting",
  connected: "Connected",
};
/** Trouble first. */
const MCP_ORDER: McpState[] = ["failed", "needs-auth", "connecting", "connected"];

export interface McpRow {
  name: string;
  state: McpState;
  /** "Connected · 12 tools", "Needs sign-in". */
  line: string;
}

/** The Details tab's servers, trouble first and then by name; null when the
 *  log reported none, an unknown state reading as connecting. */
export function mcpRows(mcp: TMcp | null | undefined): McpRow[] | null {
  if (!mcp?.servers.length) return null;
  const known = (s: string): McpState => (MCP_ORDER.includes(s as McpState) ? (s as McpState) : "connecting");
  return mcp.servers
    .map((s) => ({ name: s.name, state: known(s.state), tools: s.tools }))
    .sort((a, b) => MCP_ORDER.indexOf(a.state) - MCP_ORDER.indexOf(b.state) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }))
    .map(({ name, state, tools }) => ({
      name,
      state,
      line: tools > 0 && state === "connected" ? `${MCP_WORD[state]} · ${tools} ${tools === 1 ? "tool" : "tools"}` : MCP_WORD[state],
    }));
}

/** "Opus 5.5" for "claude-opus-5-5" or "claude-opus-4-5-20251101"; "Opus"
 *  for "opus"; anything else as it is. */
export function modelWord(id: string): string {
  const raw = id.trim();
  const gem = /^gemini-(?:\d+-)?(neon|carbon|helium|hydrogen)-(low|medium|high|xhigh)$/i.exec(raw);
  if (gem) {
    const fam = gem[1][0].toUpperCase() + gem[1].slice(1).toLowerCase();
    const eff = gem[2].toLowerCase() === "xhigh" ? "XHigh" : gem[2][0].toUpperCase() + gem[2].slice(1).toLowerCase();
    return `${fam} (${eff})`;
  }
  const m = /^(?:claude-)?(opus|sonnet|haiku|fable)(?:-(\d+)(?:-(\d{1,2}))?)?(?:-\d{8})?(\[1m\])?$/i.exec(raw);
  if (!m) return id.trim();
  const name = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  const version = m[2] ? ` ${m[2]}${m[3] ? `.${m[3]}` : ""}` : "";
  return `${name}${version}${m[4] ? " (1M)" : ""}`;
}

export interface DetailRow {
  label: string;
  value: string;
}

const DEFAULT = "The CLI's default";
const set = (x: string | null | undefined) => (x && x !== "default" ? x : null);

/** The Details tab's facts. The model is the one the log says answered,
 *  else the one the thread was started with. Started and turns count from
 *  what's kept of the log: a long thread's first entries are dropped, so
 *  then they say "or earlier" and "+". `permission` is the project's level,
 *  in words, for a Claude thread; null leaves the row out. */
export function detailRows(
  agent: { model: string | null; effort: string | null },
  read: { entries: Entry[]; dropped: number; context?: { model?: string | null } } | null,
  permission: string | null,
  now: number,
): DetailRow[] {
  const model = set(read?.context?.model) ?? set(agent.model);
  const rows: DetailRow[] = [
    { label: "Model", value: model ? modelWord(model) : DEFAULT },
    { label: "Effort", value: set(agent.effort) ?? DEFAULT },
  ];
  if (permission) rows.push({ label: "Permissions", value: permission });
  const first = read?.entries[0];
  if (read && first) {
    const cut = read.dropped > 0;
    const turns = read.entries.filter((e) => e.kind === "you").length;
    rows.push({ label: "Started", value: `${ago(first.at * 1000, now)}${cut ? " or earlier" : ""}` });
    rows.push({ label: "Turns", value: `${turns}${cut ? "+" : ""}` });
  }
  return rows;
}
