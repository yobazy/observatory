// The pull requests a thread's turn opened (a `gh pr create` step keeps the
// URL it printed, transcript.rs), each looked up by its address through the
// same `gh pr view` the branch's PR line uses (gh.rs) and folded the same
// way (prFold.ts). One that's the branch's own PR comes from the app's PR
// polling instead (prs.ts), so it isn't asked about twice.
import { useEffect, useSyncExternalStore } from "react";
import { foldPr, type PullRequest } from "./prFold.ts";

/** A PR's address read as its repository and number. */
export function prRef(url: string): { repo: string; number: number } | null {
  const m = /^https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/.exec(url);
  return m ? { repo: m[1], number: Number(m[2]) } : null;
}

type Known = { pr: PullRequest | null; at: number };

const known = new Map<string, Known>();
const asking = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
/** An open PR is asked about again after this; a merged or closed one stays. */
const AGAIN_MS = 60_000;

const settled = (k: Known | undefined) => k?.pr?.state === "merged" || k?.pr?.state === "closed";

type Lookup = { kind: "found"; pr: Record<string, unknown> } | { kind: "none" } | { kind: "unavailable"; reason: string };

async function ask(url: string, path: string) {
  const had = known.get(url);
  if (asking.has(url) || settled(had) || (had && Date.now() - had.at < AGAIN_MS)) return;
  asking.add(url);
  let pr: PullRequest | null = had?.pr ?? null;
  try {
    const { isPreview } = await import("./client");
    const got: Lookup = isPreview()
      ? demoLookup(url)
      : await (await import("@tauri-apps/api/core")).invoke<Lookup>("gh_pr", { path, pr: url });
    // gh unavailable or offline: keep what was known, and ask again later.
    if (got.kind === "found") pr = foldPr(got.pr);
  } catch {
    // The same: say what's known.
  } finally {
    known.set(url, { pr, at: Date.now() });
    asking.delete(url);
    version++;
    listeners.forEach((l) => l());
  }
}

/** The PR at `url`, asked of gh in the checkout at `path` while it's shown
 *  (every minute while open), or `own` when that's the branch's PR the app
 *  already follows. Null until gh has said. */
export function useOpenedPr(url: string, path: string, own: PullRequest | null): PullRequest | null {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
  const mine = own?.url === url ? own : null;
  useEffect(() => {
    if (mine || !path) return;
    void ask(url, path);
    const t = setInterval(() => {
      if (!document.hidden) void ask(url, path);
    }, 15_000);
    return () => clearInterval(t);
  }, [url, path, !!mine]);
  return mine ?? known.get(url)?.pr ?? null;
}

/** The browser preview has no gh: a made-up PR stands in. */
function demoLookup(url: string): Lookup {
  const ref = prRef(url);
  return {
    kind: "found",
    pr: {
      number: ref?.number ?? 1,
      url,
      title: "Steps show their full output when asked",
      state: "OPEN",
      isDraft: false,
      additions: 214,
      deletions: 38,
      statusCheckRollup: [{ name: "build", status: "IN_PROGRESS" }],
    },
  };
}
