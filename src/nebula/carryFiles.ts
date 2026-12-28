// Files attached to a task on this Mac (New task's and Home's boxes), whose
// paths go in its words. The task may start on another machine, or go to a
// thread there, which can't read this disk: they're copied over as it goes,
// and the copies' paths put in their place (actions.ts). Only files you
// attached: a path you typed may well be one on that machine. Remembered on
// this device, as an unfinished task is. Free of the app, so its tests run
// under Node.
import { shellQuote, withoutToken } from "./drafts.ts";

const KEY = "observatory.filesHere";
/** Attached files remembered, newest last. */
const KEEP = 200;

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

let here: string[] | null = null;

function all(): string[] {
  if (here) return here;
  try {
    const got: unknown = JSON.parse(storage()?.getItem(KEY) ?? "[]");
    here = Array.isArray(got) ? got.filter((p) => typeof p === "string") : [];
  } catch {
    here = [];
  }
  return here;
}

/** Remember `paths` as files on this Mac. */
export function fromHere(paths: string[]) {
  here = [...all().filter((p) => !paths.includes(p)), ...paths].slice(-KEEP);
  try {
    storage()?.setItem(KEY, JSON.stringify(here));
  } catch {
    // Storage full or refused: they're remembered until the app quits.
  }
}

/** The files on this Mac that `text` names, as they were attached. */
const named = (text: string) => all().filter((p) => withoutToken(text, shellQuote(p)) !== text);

export const namesHere = (text: string) => named(text).length > 0;

/** A path's last part; a folder's keeps its slash. */
export const fileName = (path: string) => path.slice(path.lastIndexOf("/", path.length - 2) + 1);

/** `text` with each file attached here copied to `machine` by `send`, and
 *  named by where it is there. One that can't be copied stops it: the agent
 *  would be told to read a file it doesn't have. */
export async function carried(text: string, machine: string, send: (path: string) => Promise<string>): Promise<string> {
  let out = text;
  for (const path of named(text)) {
    let at: string;
    try {
      at = await send(path);
    } catch (e) {
      throw new Error(`Couldn't copy ${fileName(path)} to ${machine}: ${e instanceof Error ? e.message : String(e)}`);
    }
    const esc = shellQuote(path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(^|\\s)${esc}(?=\\s|$)`, "g"), (_, before: string) => before + shellQuote(at));
  }
  return out;
}
