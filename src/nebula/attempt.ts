import { flash } from "./store";

/** Do `what`, and say so in the notice line if it fails: for a click nothing
 *  else waits on, such as Restart while the thread's machine is away. */
export async function attempt(what: Promise<unknown>): Promise<void> {
  try {
    await what;
  } catch (e) {
    flash(e instanceof Error ? e.message : String(e));
  }
}
