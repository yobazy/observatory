// Add a project's decisions without the dialog (S88): what a pasted git URL
// clones and the folder it lands in, a free folder name when that one's
// taken, a new project's name, and paths as the dialog shows them. Pure, so
// its tests run under Node. The Rust side (project_add/) checks the name
// and the folder again before it touches the disk.

/** What a clone takes: the URL for git, and the folder it goes in. */
export interface CloneSource {
  url: string;
  /** The repo's name: the folder it clones into. */
  name: string;
  /** The part of the path before it, for a second choice of folder name. */
  owner: string | null;
}

const JUNK = "That doesn't look like a git URL. Try https://…, git@host:owner/repo, or owner/repo for GitHub.";

/** Why `name` can't be a folder made in a parent, or null when it can. */
export function nameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return "Give it a name.";
  if (/[/\\]/.test(n)) return "A name, not a path: no slashes.";
  if (n === "." || n === "..") return `${n} isn't a folder name.`;
  return null;
}

/** The path part of a git URL in any of its forms, or null for junk. */
function pathOf(s: string): string | null {
  const scheme = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(s);
  if (scheme) {
    if (!["https", "http", "ssh", "git", "file", "git+ssh", "ssh+git"].includes(scheme[1].toLowerCase())) return null;
    const rest = scheme[2].replace(/[?#].*$/, "");
    // file:///srv/x.git has no host; every other kind starts with one.
    if (scheme[1].toLowerCase() === "file") return rest;
    const slash = rest.indexOf("/");
    return slash > 0 ? rest.slice(slash) : null;
  }
  // scp-style: [user@]host:path, with no slash before the colon.
  const scp = /^(?:[^@/\s]+@)?[^:/\s]+:(.+)$/.exec(s);
  if (scp) return scp[1];
  if (s.startsWith("/") || s.startsWith("~/")) return s;
  return null;
}

/** What `input` clones: a GitHub `owner/repo` as its https URL, anything
 *  else (an https or ssh URL, `git@host:owner/repo`, a path on the machine)
 *  as it is; the folder is the path's last part without `.git`. */
export function cloneSource(input: string): CloneSource | { error: string } {
  const s = input.trim();
  if (!s) return { error: "Paste a git URL, or owner/repo for GitHub." };
  if (/\s/.test(s) || s.startsWith("-")) return { error: JUNK };
  const short = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(s);
  if (short && !s.startsWith(".")) {
    const name = short[2].replace(/\.git$/, "");
    if (nameProblem(name)) return { error: "There's no repository name in that." };
    return { url: `https://github.com/${short[1]}/${name}.git`, name, owner: short[1] };
  }
  const path = pathOf(s);
  if (path == null) return { error: JUNK };
  const parts = path.split("/").filter(Boolean);
  const name = (parts.pop() ?? "").replace(/\.git$/, "");
  if (!name || nameProblem(name)) return { error: "There's no repository name in that URL." };
  const owner = parts.pop() ?? null;
  return { url: s, name, owner: owner && owner !== "~" ? owner : null };
}

/** The folder names a clone of `name` tries, in order: its own, then with
 *  its owner (`shop-acme`), then numbered (`shop-2`, `shop-3`…). */
export function folderCandidates(name: string, owner: string | null, upTo = 50): string[] {
  const out = [name];
  if (owner && owner !== name) out.push(`${name}-${owner}`);
  for (let i = 2; i <= upTo; i++) out.push(`${name}-${i}`);
  return out;
}

/** The first of `folderCandidates` that's free in the parent: `isFree`
 *  answers for a name (missing, or an empty folder). */
export async function freeFolderName(name: string, owner: string | null, isFree: (name: string) => boolean | Promise<boolean>): Promise<string | null> {
  for (const n of folderCandidates(name, owner)) if (await isFree(n)) return n;
  return null;
}

export const joinPath = (parent: string, name: string) => `${parent.replace(/\/+$/, "")}/${name.trim()}`;

/** The last part of a path, for saying what was added. */
export const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

/** `path` with the home folder written as ~, the way the dialog shows it. */
export function tildify(path: string, home: string | null): string {
  if (!home) return path;
  const h = home.replace(/\/+$/, "");
  if (path === h) return "~";
  return path.startsWith(`${h}/`) ? `~${path.slice(h.length)}` : path;
}

/** Where new projects go unless Settings says: ~/Programming when the home
 *  folder has one, else the home folder. */
export function defaultProjectsFolder(home: string, hasProgramming: boolean): string {
  return hasProgramming ? joinPath(home, "Programming") : home;
}

/** `path` under `root`, as a row of Import repositories shows it. */
export function relativeTo(root: string, path: string): string {
  const r = root.replace(/\/+$/, "");
  return path.startsWith(`${r}/`) ? path.slice(r.length + 1) : path;
}

/** A clone's progress as the dialog's line says it. */
export function progressLine(phase: string | null | undefined, percent: number | null | undefined): string {
  if (!phase) return "Starting the clone…";
  return percent == null ? phase : `${phase} · ${percent}%`;
}

/** The machine the add dialog starts on: the one asked for, else the one
 *  picked last time while it's still reachable, else here (null). */
export function startMachine(asked: string | null | undefined, last: string | null, reachable: string[]): string | null {
  if (asked !== undefined) return asked;
  return last !== null && reachable.includes(last) ? last : null;
}

/** Browse folder's entries in the ＋ menu: one when there's only here,
 *  else one per machine that can be reached, here first. */
export function browseEntries(reachable: string[], here: string): { label: string; machine: string | null }[] {
  if (!reachable.length) return [{ label: "Browse folder…", machine: null }];
  return [null, ...reachable].map((m) => ({ label: `Browse folder on ${m ?? here}…`, machine: m }));
}
