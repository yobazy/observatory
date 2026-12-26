// One project in each place it lives (S69), as Orca's getProjectIdentityKey
// groups them: by the GitHub owner/repo of the checkout's origin, else by the
// origin URL made canonical (ssh and https the same), else one project per
// machine. Each group carries its locations (which machine, which of that
// machine's projects, its folder, whether the machine is reached), in the
// machines' order. Pure, so its tests run under Node; the phone's Projects
// tab (S75) and New task's "Run on" (S70) list these.
import type { Project } from "./types";
import { isChats } from "./chats.ts";
import { rank } from "./priority.ts";

/** What's known about where a project was cloned from: the origin's URL as
 *  its config has it (`git_origin`), and GitHub's owner/repo when gh could
 *  say (`gh_repo_slug`). Absent while it hasn't been asked yet. */
export interface Origin {
  url: string | null;
  slug: string | null;
}

/** A paired machine and the projects the phone knows it has. */
export interface Machine {
  hostId: string;
  name: string;
  world: { projects: Record<string, Project> };
  /** Its socket is up and its daemon answers. */
  online: boolean;
  /** Its desktop's project priorities, by repo path. */
  projectPriorities?: Record<string, string>;
}

export interface Location {
  hostId: string;
  hostName: string;
  /** The project's id on that machine's daemon. */
  projectId: string;
  /** What that machine calls it. */
  name: string;
  /** Its main checkout there. */
  path: string;
  online: boolean;
}

export interface ProjectGroup {
  /** `github:owner/repo`, `git:host/path` or `local:<host>:<project>`. */
  key: string;
  name: string;
  /** owner/repo, the canonical remote, or the folder when it's on one machine only. */
  detail: string;
  /** What to clone it from on another machine: its origin's URL, or GitHub's
   *  owner/repo when that's all that's known; null when it has neither. */
  source: string | null;
  locations: Location[];
}

/** Where a project's origin is cached: one entry per machine and project. */
export const originKey = (hostId: string, projectId: string) => `${hostId}\n${projectId}`;
export const hostOfKey = (key: string) => key.split("\n")[0];

const trimPath = (p: string) =>
  p
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");

/** A remote's host and path, as written: `git@host:path` (scp-like), or a
 *  URL with a host. A local path or `file://` names nothing on another
 *  machine, so it's null. */
function parseRemote(url: string): { host: string; path: string } | null {
  const s = url.trim();
  if (!s || /^[A-Za-z]:[\\/]/.test(s)) return null;
  if (!s.includes("://")) {
    const scp = /^([^@\s:/]+@)?([^:\s/]+):(.+)$/.exec(s);
    if (!scp) return null;
    const path = trimPath(scp[3]);
    return scp[2] && path ? { host: scp[2], path } : null;
  }
  try {
    const u = new URL(s);
    const path = trimPath(decodeURIComponent(u.pathname));
    return u.hostname && path ? { host: u.hostname, path } : null;
  } catch {
    return null;
  }
}

/** `host/path` in lower case, without `.git`, a port or a user: the same
 *  for a repo's ssh and https URLs. */
export function canonicalRemote(url: string): string | null {
  const r = parseRemote(url);
  return r ? `${r.host}/${r.path}`.toLowerCase() : null;
}

/** github.com, and the ssh aliases people give it (`github.com-work`). */
const isGitHub = (host: string) => /^(www\.|ssh\.)?github\.com(-[\w.-]+)?$/i.test(host);

/** `owner/repo` for a remote on github.com, as written; else null. */
export function githubSlug(url: string): string | null {
  const r = parseRemote(url);
  if (!r || !isGitHub(r.host)) return null;
  const parts = r.path.split("/");
  return parts.length === 2 && parts[0] && parts[1] ? r.path : null;
}

/** Which group a machine's project goes in, and what to say under its name. */
function identity(hostId: string, projectId: string, path: string, origin: Origin | undefined): { key: string; detail: string } {
  const slug = origin?.slug ?? (origin?.url ? githubSlug(origin.url) : null);
  if (slug) return { key: `github:${slug.toLowerCase()}`, detail: slug };
  const canonical = origin?.url ? canonicalRemote(origin.url) : null;
  if (canonical) return { key: `git:${canonical}`, detail: canonical };
  return { key: `local:${hostId}:${projectId}`, detail: path };
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/** Every paired machine's projects, one entry per project however many
 *  machines have it: by priority (the most urgent any of its machines gives
 *  it), then where it is on the first machine that has it (the machines in
 *  their order, each in its own order), then by name. The chats' folder
 *  (chats.ts) isn't one. */
export function groupProjects(machines: Machine[], origins: Record<string, Origin>): ProjectGroup[] {
  type Ranked = ProjectGroup & { prio: number; at: [number, number] };
  const groups = new Map<string, Ranked>();
  machines.forEach((m, mi) => {
    const projects = Object.values(m.world.projects).filter((p) => !isChats(p)).sort((a, b) => a.sort_order - b.sort_order || byName(a.name, b.name));
    projects.forEach((p, i) => {
      const origin = origins[originKey(m.hostId, p.id)];
      const { key, detail } = identity(m.hostId, p.id, p.repo_path, origin);
      const at: Location = { hostId: m.hostId, hostName: m.name, projectId: p.id, name: p.name, path: p.repo_path, online: m.online };
      const prio = rank(m.projectPriorities?.[p.repo_path]);
      const group = groups.get(key);
      const source = origin?.url ?? origin?.slug ?? null;
      if (group) {
        group.locations.push(at);
        group.source ??= source;
        group.prio = Math.min(group.prio, prio);
      } else groups.set(key, { key, name: p.name, detail, source, locations: [at], prio, at: [mi, i] });
    });
  });
  return [...groups.values()]
    .sort((a, b) => a.prio - b.prio || a.at[0] - b.at[0] || a.at[1] - b.at[1] || byName(a.name, b.name))
    .map(({ prio: _prio, at: _at, ...g }) => g);
}
