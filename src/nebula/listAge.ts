// Whether a list from a chat can still change, and when it last did: "Live,
// updated 7:42 PM" while its thread is open, "Final, thread archived" after.
// Pure, so its tests run under Node.
import { when } from "./limitCard.ts";

/** `at` is when the list was last said, Unix seconds as entries carry it.
 *  `known` is false when the thread can't be read now. */
export function listAge(at: number | undefined, archived: boolean, known = true, now = Date.now()): string {
  if (archived) return "Final, thread archived";
  const updated = at ? `updated ${when(at * 1000, now).replace(/^at /, "")}` : "";
  return [known ? "Live" : "Last known", updated].filter(Boolean).join(", ");
}
