// Add a project's work (S88), for its dialog (AddProjectDialog.tsx): on this
// Mac or another machine (`machine`, null for here; hubs.ts routes it),
// where new projects go, browsing to a folder, cloning, creating, importing
// the repos in a folder, then adding through nebula's AddProject and
// opening what was added.
import { inspectFolder, isPreview, pickFolder, readCardSources, type FolderInfo } from "./client";
import { cardFor, draftCard, saveCard, type PermissionLevel, type CardSources } from "./cards";
import { addedCard } from "./permissions";
import { addProjectOn, homeFolderOn, invokeOn } from "./hubs";
import { flash, getState, setState, subscribe } from "./store";
import { setSidebarPrefs, showOnPick } from "./sidebarLayout";
import { track } from "./metricsDesktop";
import { createFolder } from "./organize";
import { baseName, defaultProjectsFolder, joinPath } from "./addSource";
import type { Project } from "./types";
import type { PickOptions } from "../web/folderPicker";

/** Open a project with nothing of it picked, in the list however that's folded. */
function open(id: string) {
  setSidebarPrefs((p) => showOnPick(p, id));
  setState({ selectedProject: id, selectedSession: null });
}

/** `inspect_folder`, with S88's `empty`. */
type Folder = FolderInfo & { empty?: boolean };

/** A clone's state (project_add/clone.rs `CloneState`). */
export interface CloneState {
  phase: string | null;
  percent: number | null;
  done: boolean;
  path: string | null;
  error: string | null;
}

/** `scan_repos` (project_add/scan.rs). */
export interface RepoScan {
  root: string;
  repos: string[];
  capped: boolean;
}

/** What Browse folder led to: added (or opened), the picker closed, or a
 *  folder that needs a word first or holds repos to import. */
export type BrowseResult =
  | { kind: "done" }
  | { kind: "cancelled" }
  | { kind: "create"; path: string }
  | { kind: "init"; path: string }
  | { kind: "error"; path: string; message: string }
  | { kind: "import"; scan: RepoScan };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function inspectOn(machine: string | null, path: string): Promise<Folder> {
  return machine ? invokeOn<Folder>(machine, "inspect_folder", { path }) : inspectFolder(path);
}

/** Whether a clone or a new project can go at `path`: nothing's there, or
 *  an empty folder. */
export async function isFreeOn(machine: string | null, path: string): Promise<boolean> {
  const f = await inspectOn(machine, path);
  return !f.exists || f.empty === true;
}

/** Where new projects go on `machine`, and its home folder for showing
 *  paths with ~: Settings' choice here, else ~/Programming when there's
 *  one, else home. */
export async function projectsFolderOn(machine: string | null): Promise<{ folder: string | null; home: string | null }> {
  const home = await homeFolderOn(machine);
  const set = machine ? undefined : getState().prefs.projectsFolder;
  if (set) return { folder: set, home };
  if (!home) return { folder: null, home };
  const programming = await inspectOn(machine, joinPath(home, "Programming")).catch(() => null);
  return { folder: defaultProjectsFolder(home, !!programming?.exists), home };
}

/** A folder picked on `machine`: the system's picker here, a browser of
 *  that machine's folders (web/folderPicker.ts) on another, with its
 *  projects marked. `action` says what its button does with a folder. */
export async function pickFolderOn(
  machine: string | null,
  start: string | undefined,
  title: string,
  how: Pick<PickOptions, "action" | "checkoutsLead"> = {},
): Promise<string | null> {
  if (!machine) return pickFolder(start, title);
  const { pickFolderOnHub } = await import("../web/folderPicker");
  // Its projects folder is ~/Programming or home there (projectsFolderOn),
  // which the browser's places have already.
  return pickFolderOnHub(start, {
    ...how,
    title,
    machine,
    call: (cmd, args) => invokeOn(machine, cmd, args),
    projectAt: (path, exact) => projectAt(machine, path, exact)?.name,
  });
}

/** The project that already owns `path` on `machine`: it, or a folder above
 *  it (unless `exact`), is a project's repo or one of its checkouts (the
 *  TUI's `project_at_path`). */
export function projectAt(machine: string | null, path: string, exact = false): Project | undefined {
  const s = getState();
  const here = (id: string) => (s.machineOf[id] ?? null) === machine;
  const owners = new Map<string, string>();
  for (const p of Object.values(s.projects)) if (here(p.id)) owners.set(p.repo_path.replace(/\/+$/, ""), p.id);
  for (const w of Object.values(s.worktrees)) if (here(w.id)) owners.set(w.path.replace(/\/+$/, ""), w.project_id);
  for (let dir: string | undefined = path.replace(/\/+$/, ""); dir; dir = exact ? undefined : dir.slice(0, Math.max(0, dir.lastIndexOf("/"))) || undefined) {
    const id = owners.get(dir);
    if (id && s.projects[id]) return s.projects[id];
  }
  return undefined;
}

/** The permissions level picked in the dialog, as the new project's own:
 *  on its card, and on another machine in that machine's nebula settings
 *  too, where its serve reads it (permission_serve.rs). */
async function keepLevel(machine: string | null, id: string, repo: string, level: PermissionLevel): Promise<void> {
  // Read where the folder is: a card drafted from nothing has no checks, and its threads would never be checked.
  const sources = await (machine ? invokeOn<CardSources>(machine, "read_card_sources", { path: repo }) : readCardSources(repo)).catch(() => null);
  saveCard(id, addedCard(cardFor(id), draftCard(sources ?? { files: [], isGitRepo: true }), level));
  if (machine) await invokeOn(machine, "write_project_setting", { repo, field: "permissions", value: level }).catch(() => {});
}

/** Add `path` as a project on `machine`, with `level` as its own, and say
 *  so. It's opened too, unless something waits to use it (`select`). Its id. */
export async function addAndOpen(machine: string | null, path: string, kind: string, level: PermissionLevel, createMissing = false, select = true): Promise<string> {
  try {
    const id = await addProjectOn(machine, path, createMissing);
    await keepLevel(machine, id, path, level);
    if (select) open(id);
    else await arrived([id]);
    track("action", "project.add", { ok: true, kind });
    flash(`Added ${baseName(path)}`);
    return id;
  } catch (e) {
    track("action", "project.add", { ok: false, kind });
    throw e;
  }
}

/** Browse folder: pick one and add it, the way the TUI's open-project
 *  prompt does. A folder that's already a project opens it; a missing one
 *  or one outside git asks first; one that holds repos lists them to
 *  import. */
export async function browseFolder(machine: string | null, level: PermissionLevel, start?: string): Promise<BrowseResult> {
  const picked = await pickFolderOn(machine, start, "Open a folder as a project", {
    action: (name, project) => (project ? `Open ${project}` : `Add ${name}`),
    checkoutsLead: true,
  });
  if (!picked) return { kind: "cancelled" };
  const folder = await inspectOn(machine, picked);
  if (!folder.exists) return { kind: "create", path: picked };
  const known = projectAt(machine, folder.path);
  if (known) {
    open(known.id);
    flash(`${known.name} is already a project, so it's open now`);
    return { kind: "done" };
  }
  if (!folder.inGitRepo) {
    const scan = isPreview() ? null : await invokeOn<RepoScan>(machine, "scan_repos", { path: folder.path }).catch(() => null);
    return scan?.repos.length ? { kind: "import", scan } : { kind: "init", path: picked };
  }
  try {
    await addAndOpen(machine, picked, "folder", level);
    return { kind: "done" };
  } catch (e) {
    return { kind: "error", path: picked, message: errText(e) };
  }
}

export const startClone = (machine: string | null, url: string, parent: string, name: string) =>
  invokeOn<string>(machine, "clone_start", { url, parent, name });
export const pollClone = (machine: string | null, id: string) => invokeOn<CloneState>(machine, "clone_poll", { id });
export const cancelClone = (machine: string | null, id: string) => invokeOn<void>(machine, "clone_cancel", { id });
export const createProjectOn = (machine: string | null, parent: string, name: string) =>
  invokeOn<string>(machine, "create_project", { parent, name });

/** Resolves once every one of `ids` is in the store (their Snapshot or
 *  ProjectAdded has come), or after `ms` regardless. */
function arrived(ids: string[], ms = 5000): Promise<void> {
  return new Promise((resolve) => {
    const all = () => ids.every((id) => getState().projects[id]);
    if (all()) return resolve();
    const stop = subscribe(() => all() && done());
    const timer = setTimeout(() => done(), ms);
    function done() {
      stop();
      clearTimeout(timer);
      resolve();
    }
  });
}

/** Add each of `repos` as a project on `machine`, each with `level` as its
 *  own; with `folder`, put them in a sidebar folder of that name. Resolves
 *  with what failed, by path. */
export async function importRepos(machine: string | null, repos: string[], folder: string | null, level: PermissionLevel): Promise<{ added: number; failed: string[] }> {
  const ids: string[] = [];
  const failed: string[] = [];
  for (const repo of repos) {
    try {
      const id = await addProjectOn(machine, repo);
      ids.push(id);
      await keepLevel(machine, id, repo, level);
    } catch (e) {
      failed.push(`${baseName(repo)}: ${errText(e)}`);
    }
  }
  track("action", "project.add", { ok: ids.length > 0, kind: "import" });
  if (!ids.length) return { added: 0, failed };
  await arrived(ids);
  const s = getState();
  const paths = ids.map((id) => s.projects[id]?.repo_path).filter((p): p is string => !!p);
  if (folder && paths.length) await createFolder(folder, paths);
  open(ids[0]);
  const what = ids.length === 1 ? baseName(repos[0]) : `${ids.length} projects`;
  flash(folder ? `Added ${what} in ${folder}` : `Added ${what}`);
  return { added: ids.length, failed };
}
