// A step's whole output, asked of the app only when you open it
// (step_output.rs reads it back from the log): the thread's entries keep
// only the end of what a failure printed. Which steps have one, and how a
// cut one says its size. The helpers above the loader are pure, so their
// tests run under plain Node.
import { EDITS, PLANS, type TStep } from "./transcript.ts";

export interface StepOutputText {
  text: string;
  /** The whole output's size in bytes. */
  total: number;
  /** `text` is only its start. */
  cut: boolean;
}

/** Where a step's call was made, to find its log: the thread's session, and
 *  for a subagent's step the call that sent it off. */
export interface OutputSource {
  session: string;
  kind?: string;
  call?: string;
  agent?: string;
}

/** Whether a step's whole output can be asked for: a call that came back,
 *  with an id to find it by. An edit shows its change instead, the plan its
 *  list, and a subagent its own thread. */
export function hasOutput(s: TStep): boolean {
  return !!s.id && s.ok !== null && !EDITS.has(s.tool) && !PLANS.has(s.tool) && s.tool !== "Agent" && s.tool !== "Task";
}

/** "812 bytes", "14 KB", "4.2 MB". */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1).replace(/\.0$/, "") : Math.round(mb)} MB`;
}

/** What a cut output says under it: "Showing the first 4 MB of 12 MB." */
export function partialNote(o: StepOutputText): string | null {
  if (!o.cut) return null;
  const shown = new TextEncoder().encode(o.text).length;
  return `Showing the first ${sizeLabel(shown)} of ${sizeLabel(o.total)}.`;
}

/** The whole output of `step`, or null when no log has it. */
export async function loadOutput(src: OutputSource, step: TStep): Promise<StepOutputText | null> {
  const { isPreview } = await import("./client");
  if (isPreview()) return demoOutput(step);
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<StepOutputText | null>("step_output", {
    session: src.session,
    kind: src.kind ?? null,
    id: step.id,
    call: src.call ?? null,
    agent: src.agent ?? null,
  });
}

/** The browser preview has no logs: a long made-up output stands in. */
function demoOutput(step: TStep): StepOutputText {
  const text =
    step.ok === false
      ? `${step.detail ?? "Error"}\n`
      : Array.from({ length: 120 }, (_, i) => `${String(i + 1).padStart(3)}  ${step.target || step.tool} line ${i + 1}`).join("\n");
  return { text, total: text.length, cut: false };
}
