// Add project (S68), the decisions without the screens: what a picked folder
// is to nebula (already a project, outside git, missing, or ready to add),
// a new project's name, and the folder a clone or a new project goes in.
// Pure, so its tests run under Node.
import type { Project } from "@shared/nebula/types";
import type { World } from "./reducer";

/** `list_folders` (serve/folders.rs). */
export interface Listing {
  path: string;
  parent: string | null;
  folders: string[];
  /** This folder is a git checkout. */
  repo: boolean;
  /** Which of `folders` are git checkouts. */
  checkouts?: string[];
}

/** `inspect_folder` (daemon.rs). */
export interface FolderInfo {
  exists: boolean;
  path: string;
  inGitRepo: boolean;
}

export type AddPlan =
  | { kind: "known"; project: Project }
  | { kind: "create" }
  | { kind: "init" }
  | { kind: "add" };

const parentOf = (path: string): string | undefined => {
  const cut = path.replace(/\/+$/, "").lastIndexOf("/");
  return cut > 0 ? path.slice(0, cut) : undefined;
};

/** The project that already owns `path`: it, or a folder above it, is a
 *  project's repo or one of its checkouts (the desktop's AddProject.tsx). */
export function projectAt(world: World, path: string): Project | undefined {
  const owners = new Map<string, string>();
  for (const p of Object.values(world.projects)) owners.set(p.repo_path, p.id);
  for (const w of Object.values(world.worktrees)) owners.set(w.path, w.project_id);
  for (let dir: string | undefined = path.replace(/\/+$/, ""); dir; dir = parentOf(dir)) {
    const id = owners.get(dir);
    if (id && world.projects[id]) return world.projects[id];
  }
  return undefined;
}

/** What adding `folder` takes, as the desktop's add flow decides it: a
 *  project already there opens; a missing folder or one outside git asks
 *  first (then AddProject with create_missing); else it's added. */
export function planAdd(world: World, folder: FolderInfo): AddPlan {
  if (!folder.exists) return { kind: "create" };
  const project = projectAt(world, folder.path);
  if (project) return { kind: "known", project };
  return folder.inGitRepo ? { kind: "add" } : { kind: "init" };
}

/** Why `name` can't be a new project's folder, or null when it can. */
export function nameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return "Give it a name.";
  if (n.includes("/")) return "A name, not a path: no slashes.";
  if (n === "." || n === ".." || n.startsWith(".")) return "A name that doesn't start with a dot.";
  return null;
}

export const joinPath = (parent: string, name: string) => `${parent.replace(/\/+$/, "")}/${name.trim()}`;

/** The last part of a path, for saying what was added. */
export const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

/** Where a clone or a new project goes unless you pick: the machine's
 *  "Where new projects go" (its desktop prefs, S88) when set, else
 *  ~/Programming when the home folder has one, else the home folder. */
export function defaultParent(home: Listing, projectsFolder?: string): string {
  if (projectsFolder) return projectsFolder;
  return home.folders.includes("Programming") ? joinPath(home.path, "Programming") : home.path;
}

/** The folders to jump to from the browser: home first, then ~/Programming
 *  when it exists. */
export function shortcuts(home: Listing): { label: string; path: string }[] {
  const out = [{ label: "Home", path: home.path }];
  if (home.folders.includes("Programming")) out.push({ label: "Programming", path: joinPath(home.path, "Programming") });
  return out;
}
