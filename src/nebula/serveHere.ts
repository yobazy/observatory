// Whether this Mac runs the server that would keep the assistant here
// (Settings › Machines › Your phone): asked before a move here, so its old
// home isn't told to stop for one that can't start.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { isRunning, type ServeStatus } from "./phoneServe";

/** The preview's, on once it's been turned on. */
let shown = false;

/** Null when it can't say. */
export const servesHere = (): Promise<boolean | null> =>
  isPreview()
    ? Promise.resolve(shown)
    : invoke<ServeStatus>("phone_serve_status").then(
        (s) => s.on || isRunning(s),
        () => null,
      );

/** Turn it on, as its own switch does. */
export async function serveHere(): Promise<void> {
  if (isPreview()) return void (shown = true);
  const s = await invoke<ServeStatus>("phone_serve_set", { on: true });
  if (!s.on && !isRunning(s)) throw new Error("its server didn't start");
}
