// The close verdict a reply ends on ("✅ Safe to close", "🟠 Keep open: …",
// "🔴 Don't close: …"), read off its end for the sidebar, autoclose and a
// lead's ARCHIVE (verdicts.ts, leadReport.ts). Kept free of the app so its
// tests run under plain Node.
import type { Chip } from "./replycard.ts";

// The verdict, anywhere in its line once its bold is gone: "✅ Safe to close.",
// "- 🟠 Keep open: waiting on 2", "Nothing changed. ✅ Safe to close".
const VERDICT = /(✅|🟠|🔴)️?\s*((?:Safe to close|Keep open|Don['’]t close|Do not close)\b.*)$/u;
const TONE = { "✅": "done", "🟠": "wait", "🔴": "bad" } as const;
// Lines a task writes for the app after its verdict, which aren't the reply's
// end: its DONE report and its ASK LEAD question (workerReport.ts), as code too.
const FOR_THE_APP = /^\s*(?:[-*•]\s+)?[`*_]*(?:DONE[`*_]*\s+(?:done|blocked|failed)|ASK LEAD)\b/i;

/** The close verdict a reply ends on: its last line, past any lines it
 *  writes for the app, read with or without bold or a trailing reason. */
export function readVerdict(text: string): Chip | null {
  const lines = text.trimEnd().split("\n");
  let last = lines.pop();
  while (last !== undefined && (!last.trim() || FOR_THE_APP.test(last))) last = lines.pop();
  const m = last ? VERDICT.exec(last.replace(/\*\*|__/g, "")) : null;
  return m ? { tone: TONE[m[1] as keyof typeof TONE], text: m[2].trim() } : null;
}
