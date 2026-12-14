// A subagent's own thread, as transcript.rs reads it from its log, or made
// up in the browser preview: for its sheet, and for its turn's changed files.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../../nebula/client";
import type { Transcript } from "../../nebula/transcript";

/** The thread of the subagent `call` sent off; null when there's no log. */
export async function readSubagent(session: string, call: string, agent: string | null): Promise<Transcript | null> {
  try {
    return isPreview()
      ? await (await import("../../nebula/mockThread")).mockSubagent(call)
      : await invoke<Transcript | null>("subagent_transcript", { session, call, agent, from: null });
  } catch {
    return null;
  }
}
