// Merge, from a button a reply offered. GitHub is asked when you press it,
// and again once you've said yes: if the answer isn't word for word what you
// said yes to (another commit, another base, a new title), nothing merges.
// Free of the app, so its tests run under plain Node.
import type { MayMerge, Merging } from "./blockDo.ts";

export interface ReplyMergeDeps {
  /** What GitHub says now, and whether the thread may merge it. */
  look: () => Promise<MayMerge>;
  /** Merges at commit `head` only; resolves with how. */
  merge: (head: string) => Promise<string>;
}

/** The question to ask you, or throws why there's none. */
export async function askToMerge({ look }: Pick<ReplyMergeDeps, "look">): Promise<Merging> {
  const may = await look();
  if (!may.ok) throw new Error(may.why);
  return may.pr;
}

/** Your yes to `agreed`. */
export async function mergeAgreed(agreed: Merging, deps: ReplyMergeDeps): Promise<string> {
  const now = await askToMerge(deps);
  if (now.head !== agreed.head || now.title !== agreed.title || now.body !== agreed.body)
    throw new Error(`#${agreed.number} changed on GitHub while this was open, so nothing merged. Close this and look again.`);
  return deps.merge(agreed.head);
}
