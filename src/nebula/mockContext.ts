// The browser preview's threads for the Read view's context parts
// (mockReads.ts, `localStorage["mock.reader"]` set to one of these):
// "context40" / "context90" a reply whose request filled that much of a
// 200k window; "compact" a compaction with its sizes; "compacting" the
// running row; "limit" a usage limit that resets in two hours, "limitpast"
// one that already has, "limitopen" one that doesn't say when; "halt" a turn you stopped. The same states
// scripts/fake-context.py logs for the sandbox, as transcript.rs reads them.
// Every other thread's newest request comes from `demoContext`, so the strip
// under the reply box has a ring to show. Nothing here runs in the app.
import type { Entry, Transcript } from "./transcript";

const MODEL = "claude-opus-5-5";

/** "3pm" or "3:30pm", the way Claude Code's limit line says a time. */
const clock = (ms: number) => {
  const d = new Date(ms);
  const h = d.getHours();
  const m = d.getMinutes();
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
};

/** A thread's newest request in the demo: between 12% and 86% of its
 *  window, the same for the same thread, on the model its kind runs. */
export function demoContext(agentId: string, kind: string, nowMs: number): Transcript["context"] {
  let h = 0;
  for (const ch of agentId) h = (h * 31 + ch.charCodeAt(0)) % 1000;
  const codex = kind === "codex";
  const window = codex ? 258_400 : 200_000;
  return { tokens: Math.round((window * (12 + (h % 75))) / 100), model: codex ? "gpt-5.5" : MODEL, window: codex ? window : null, at: nowMs };
}

export function contextThread(mode: string, base: Entry[], nowMs: number): Transcript | null {
  const nowSec = Math.floor(nowMs / 1000);
  const entries = [...base];
  const add = (kind: Entry["kind"], text: string, steps: Entry["steps"] = []) => entries.push({ n: entries.length, kind, text, at: nowSec - 60, steps });
  const pct = mode.match(/^context(\d+)$/);
  if (pct || mode === "compacting") {
    return { entries, dropped: 0, turnEndedAt: nowMs - 60_000, context: { tokens: (200_000 * Number(pct?.[1] ?? 40)) / 100, model: MODEL, at: nowMs } };
  }
  if (mode === "compact") {
    add("summary", "This session is being continued from a previous conversation that ran out of context.\n\nSummary:\n1. Primary Request and Intent:\n   The user asked to fix the slugs.");
    const n = entries.length - 1;
    add("you", "carry on");
    add("claude", "Picking up where it left off: the slugs are unique now.\n\n✅ Safe to close");
    return {
      entries,
      dropped: 0,
      turnEndedAt: nowMs - 60_000,
      context: { tokens: 9_800, model: MODEL, at: nowMs },
      compactions: [{ n, before: 152_345, after: 9_800, trigger: "manual", at: nowMs - 90_000 }],
    };
  }
  if (mode === "limit" || mode === "limitpast" || mode === "limitopen") {
    // Hit three minutes ago and resetting on the hour two hours on; or hit
    // two hours ago, and reset half an hour ago.
    const at = mode !== "limitpast" ? nowMs - 3 * 60_000 : nowMs - 2 * 3_600_000;
    const resets = mode === "limit" ? Math.ceil((nowMs + 2 * 3_600_000) / 3_600_000) * 3_600_000 : Math.floor((nowMs - 30 * 60_000) / 60_000) * 60_000;
    const text = mode === "limitopen" ? "You've hit your usage limit." : `You've hit your session limit · resets ${clock(resets)}`;
    add("you", "run the migration on staging");
    add("claude", text);
    return { entries, dropped: 0, turnEndedAt: at, context: { tokens: 120_000, model: MODEL, at }, limit: { text, at } };
  }
  if (mode === "halt") {
    add("you", "run the e2e suite");
    add("steps", "", [{ tool: "Bash", target: "npm run e2e", ok: false, interrupted: true, startMs: nowMs - 70_000, endMs: nowMs - 64_000 }]);
    add("stopped", "");
    return { entries, dropped: 0, turnEndedAt: nowMs - 64_000, context: { tokens: 64_000, model: MODEL, at: nowMs - 64_000 } };
  }
  return null;
}
