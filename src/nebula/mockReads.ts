// The browser preview's reads of a thread (useTranscript), with a few made
// up for the Read view's harder cases: `localStorage["mock.reader"]` set to
// "long" makes the long thread (a5) 600 entries whose last run of steps grows
// every read, as a busy thread's does; "steps" makes it a few turns of tool
// calls (mockSteps.ts), and "working" those and a long turn under way;
// "context40", "compact", "limit", "halt" and the
// like show the context parts (mockContext.ts); "gone" makes its log vanish 10 seconds
// after the app starts; "error" makes every read fail. A Claude thread's read
// carries a few MCP servers, one failed and one waiting on a sign-in, for the
// inspector's Details. Nothing here runs in the app.
import { getState } from "./store";
import { mockTranscript } from "./mock";
import { storyRead } from "./mockStory";
import { longThread } from "./mockThread";
import { stepsThread, workingThread } from "./mockSteps";
import { contextThread, demoContext } from "./mockContext";
import type { Entry, TStep, Transcript } from "./transcript";
import type { TMcp } from "./inspectorThread";

const SIZE = 600;
const started = Date.now();
/** When "gone" takes the log away. */
const GONE_MS = 10_000;

/** A thread of SIZE entries: the long thread over and over, its last entry a
 *  run of steps one longer every 2.5 seconds, its newest still going. */
export function liveLongThread(root: string, nowMs: number): Entry[] {
  const turn = longThread(root, Math.floor(started / 1000));
  const out: Entry[] = [];
  for (let i = 0; out.length < SIZE - 1; i++) {
    const e = turn[i % turn.length];
    out.push({ ...e, n: out.length });
  }
  const k = 1 + Math.floor((nowMs - started) / 2500);
  const steps: TStep[] = Array.from({ length: k }, (_, i) => ({
    tool: i % 3 === 2 ? "Bash" : "Read",
    target: i % 3 === 2 ? "npm test" : `${root}/src/catalog/file${i}.ts`,
    ok: i === k - 1 ? null : true,
  }));
  out.push({ n: out.length, kind: "steps", text: "", at: Math.floor(nowMs / 1000), steps });
  return out;
}

const MCP = (at: number): TMcp => ({
  at,
  servers: [
    { name: "github", state: "connected", tools: 26 },
    { name: "playwright", state: "connected", tools: 21 },
    { name: "claude.ai Linear", state: "needs-auth", tools: 0 },
    { name: "sentry", state: "failed", tools: 0 },
  ],
});

/** What the preview reads for `agentId` from entry `from` on. */
export function mockRead(agentId: string, from: number | null): Transcript | null {
  const t = read(agentId, from);
  return t && getState().agents[agentId]?.kind === "claude" ? { ...t, mcp: MCP(started - 5 * 60_000) } : t;
}

function read(agentId: string, from: number | null): Transcript | null {
  const story = storyRead(agentId);
  if (story) return story;
  const mode = (() => {
    try {
      return agentId === "a5" ? localStorage.getItem("mock.reader") : null;
    } catch {
      return null;
    }
  })();
  if (mode === "error") throw "Couldn't read its log: Permission denied (os error 13)";
  if (mode === "gone" && Date.now() - started > GONE_MS) return null;
  const s = getState();
  const root = s.worktrees[s.agents.a5?.worktree_id ?? ""]?.path ?? "/tmp";
  if (mode === "working") return { entries: workingThread(root, Math.floor(started / 1000)), dropped: 0 };
  if (mode === "steps") return { entries: stepsThread(root, Math.floor(started / 1000)), dropped: 0, turnEndedAt: started - 60_000 };
  const meter = mode && mode !== "long" ? contextThread(mode, mockTranscript(s, agentId)?.entries ?? [], started) : null;
  if (meter) return meter;
  if (mode !== "long") {
    const t = mockTranscript(s, agentId);
    return t && !t.context && t.entries.length ? { ...t, context: demoContext(agentId, s.agents[agentId]?.kind ?? "claude", started) } : t;
  }
  const entries = liveLongThread(root, Date.now());
  return { entries: from === null ? entries : entries.filter((e) => e.n >= from), dropped: 0 };
}
