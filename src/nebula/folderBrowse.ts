// The folder browser's decisions without its screens, for the desktop's
// picker on another machine (web/folderPicker.ts) and the phone's
// FolderBrowser: the crumbs a path shows as, the places to jump to, a typed
// path read with ~, and what "Use this folder" says. Pure, so its tests run
// under Node and the phone imports it as `@shared/nebula/folderBrowse`.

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

export interface Crumb {
  label: string;
  path: string;
}

const trim = (p: string) => p.replace(/\/+$/, "") || "/";

/** `name` inside `parent`. */
export const childPath = (parent: string, name: string) => `${trim(parent).replace(/\/$/, "")}/${name}`;

/** The folder `path` is in; null for the root. */
export function parentPath(path: string): string | null {
  const p = trim(path);
  if (p === "/" || !p.startsWith("/")) return null;
  return p.slice(0, p.lastIndexOf("/")) || "/";
}

/** The folder's own name: ~ for home, / for the root. */
export function folderName(path: string, home: string | null): string {
  const p = trim(path);
  if (home && p === trim(home)) return "~";
  return p === "/" ? "/" : p.slice(p.lastIndexOf("/") + 1);
}

/** `path` as crumbs to tap: from ~ when it's in the home folder, else
 *  from /. The last one is the folder itself. */
export function crumbs(path: string, home: string | null): Crumb[] {
  const p = trim(path);
  const h = home ? trim(home) : null;
  const inHome = h && h !== "/" && (p === h || p.startsWith(`${h}/`));
  const out: Crumb[] = [inHome ? { label: "~", path: h } : { label: "/", path: "/" }];
  let at = inHome ? h : "";
  for (const part of p.slice(at.length).split("/").filter(Boolean)) {
    at = `${at}/${part}`;
    out.push({ label: part, path: at });
  }
  return out;
}

/** A typed path as the machine reads it: ~ and ~/… under its home folder
 *  (as typed while that isn't known yet), and a relative one under the
 *  folder you're in. */
export function typedPath(typed: string, home: string | null, here: string | null): string {
  const t = typed.trim();
  if (!t) return here ?? home ?? "";
  if (t === "~" || t.startsWith("~/")) return home ? trim(home + t.slice(1)) : trim(t);
  if (t.startsWith("/") || !here) return trim(t);
  return trim(childPath(here, t));
}

/** What's typed in the browser's one field: a path (from / or ~) names the
 *  folder to list, up to its last /, and filters it by what follows; any
 *  other text filters the folder you're in. */
export function typedFilter(typed: string, home: string | null): { dir: string | null; filter: string } {
  const t = typed.trim();
  if (t === "~") return { dir: typedPath(t, home, null), filter: "" };
  if (!t.startsWith("/") && !t.startsWith("~/")) return { dir: null, filter: t };
  const cut = t.lastIndexOf("/");
  return { dir: typedPath(t.slice(0, cut + 1), home, null), filter: t.slice(cut + 1) };
}

/** `folders` whose name has `filter` in it, in any case: those that start
 *  with it first. */
export function matchFolders(folders: string[], filter: string): string[] {
  const f = filter.trim().toLowerCase();
  if (!f) return folders;
  const has = folders.filter((n) => n.toLowerCase().includes(f));
  return [...has.filter((n) => n.toLowerCase().startsWith(f)), ...has.filter((n) => !n.toLowerCase().startsWith(f))];
}

/** What Enter in the field opens: the first folder that matches, else the
 *  path as typed; null for a filter nothing matches. `field` is what the
 *  field says then: nothing once a match is open, or the path ended with a
 *  /, so the folder it names shows all of its folders rather than the ones
 *  that match its own name, and a path that can't be opened is still there
 *  to put right. */
export function enterField(typed: string, home: string | null, here: Listing | null): { open: string; field: string } | null {
  const t = typed.trim();
  if (!t) return null;
  const to = typedFilter(t, home);
  const first = here && (!to.dir || to.dir === here.path) && to.filter ? matchFolders(here.folders, to.filter)[0] : undefined;
  if (first) return { open: childPath(here!.path, first), field: "" };
  return to.dir ? { open: typedPath(t, home, null), field: t.replace(/\/*$/, "/") } : null;
}

/** The places to jump to: home, ~/Programming when there's one, and the
 *  folder new projects go in when it's somewhere else. Each place once. */
export function quickPlaces(home: Listing | null, projectsFolder?: string | null): Crumb[] {
  if (!home) return [];
  const h = trim(home.path);
  const out: Crumb[] = [{ label: "Home", path: h }];
  if (home.folders.includes("Programming")) out.push({ label: "Programming", path: childPath(h, "Programming") });
  const pf = projectsFolder ? trim(projectsFolder) : null;
  if (pf && !out.some((p) => p.path === pf)) out.push({ label: folderName(pf, h), path: pf });
  return out;
}

/** Which of `listing`'s folders are git checkouts. */
export const checkoutSet = (listing: Listing | null) => new Set(listing?.checkouts ?? []);
