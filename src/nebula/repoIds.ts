// Each project's GitHub repo (remote.ts `RepoOf`), asked of the machine it's
// on, so a project cloned into a differently named folder on another machine
// (a repo renamed after this Mac's clone, say) still lists as one project.
// Only projects with no same-named folder on another machine are asked
// about, once each, and only while their machine is connected.
import { getState, setState, subscribe, type State } from "./store";
import { invokeOn } from "./hubs";
import { githubSlug } from "./projectGroups.ts";
import { unpairedByName } from "./remote.ts";
import type { Project } from "./types";

const asked = new Set<string>();

/** gh's owner/repo for the checkout, which follows a rename; else, on a
 *  machine whose gh can't say, the one in its origin's URL. Throws when the
 *  machine couldn't be asked. */
export async function repoOn(machine: string | null, path: string): Promise<string | null> {
  const slug = await invokeOn<string | null>(machine, "gh_repo_slug", { path }).catch((e) => {
    if (!machine) return null;
    throw e;
  });
  if (slug || !machine) return slug;
  const url = await invokeOn<string | null>(machine, "git_origin", { path });
  return url ? githubSlug(url) : null;
}

async function ask(machine: string | null, p: Project, key: string) {
  try {
    const repo = await repoOn(machine, p.repo_path);
    if (repo) setState((s) => ({ repoOf: { ...s.repoOf, [p.id]: repo.toLowerCase() } }));
  } catch {
    // The machine went away mid-ask: asked again once it's back.
    asked.delete(key);
  }
}

let seen: { projects: State["projects"]; machineOf: State["machineOf"]; hubs: State["hubs"] } | null = null;

function check() {
  const s = getState();
  if (seen && seen.projects === s.projects && seen.machineOf === s.machineOf && seen.hubs === s.hubs) return;
  seen = { projects: s.projects, machineOf: s.machineOf, hubs: s.hubs };
  for (const p of unpairedByName(s)) {
    const machine = s.machineOf[p.id] ?? null;
    if (machine && s.hubs[machine]?.state !== "connected") continue;
    const key = `${machine ?? ""}\n${p.id}\n${p.repo_path}`;
    if (asked.has(key)) continue;
    asked.add(key);
    void ask(machine, p, key);
  }
}

/** Start asking, for the Mac app's list across machines (hubs.ts). */
export function startRepoIds() {
  subscribe(check);
  check();
}
