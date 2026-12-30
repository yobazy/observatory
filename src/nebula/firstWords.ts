// What a new thread is called until it names itself: the first words of its
// task. nebula replaces them as it would `agent-1`, since the thread is still
// started with auto_title on. Pure, so its tests run under Node.
import { withoutAdded } from "./addedLines.ts";

const MOST = 48;

/** The task's first line, plain and cut at a word; "" when it has no words. */
export function firstWords(task: string): string {
  const line = withoutAdded(task)
    .split("\n")
    .map((l) => l.replace(/\p{Cc}/gu, " ").replace(/^[\s#>*_`~-]+/, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "").replace(/\s+/g, " ").trim())
    .find((l) => /[\p{L}\p{N}]/u.test(l));
  if (!line) return "";
  const letters = Array.from(line);
  if (letters.length <= MOST) return line.replace(/[.,:;]+$/, "");
  const cut = letters.slice(0, MOST).join("");
  const at = cut.lastIndexOf(" ");
  // One long word (an address, a path) is cut where it is.
  return (at > MOST / 2 ? cut.slice(0, at) : cut).replace(/[\s.,:;]+$/, "") + "…";
}
