// Tells a thread's machine that you put away what one of its replies asks, or
// took that back (decisions_away.rs), so the phone's Decisions and the number
// on its icon leave it out too. This app keeps its own list whatever comes of
// it: an older machine doesn't know the command.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";

export function tellAway(agentId: string, entry: number, back = false) {
  if (isPreview()) return;
  void invoke("decisions_put_away", { agent: agentId, keys: [`${agentId}:${entry}`], back }).catch(() => {});
}
