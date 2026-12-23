// The project an idea is under. It names one by its repo path, and another
// machine's copy of a project has a path of its own (pc's, for an idea saved
// from a pc thread): the list shows the two as one, so its ideas go together
// under the path the list has.
import { projectTwins, type State } from "./store.ts";
import type { Idea } from "./ideaList.ts";

type Projects = Pick<State, "projects" | "machineOf">;

/** The repo path of the project `repo` is listed as: itself, unless it's
 *  another machine's copy of one here. */
export function listedRepo(s: Projects, repo: string | null): string | null {
  const named = repo === null ? [] : Object.values(s.projects).filter((p) => p.repo_path === repo);
  const twins = projectTwins(s);
  // The same path on both machines is already the listed one.
  if (!named.length || named.some((p) => !twins.has(p.id))) return repo;
  return s.projects[twins.get(named[0].id)!]?.repo_path ?? repo;
}

/** The ideas, each under its listed project; the same list when all are. */
export function underListed(s: Projects, ideas: Idea[]): Idea[] {
  const to = new Map([...new Set(ideas.map((i) => i.project))].map((p) => [p, listedRepo(s, p)]));
  if ([...to].every(([from, listed]) => from === listed)) return ideas;
  return ideas.map((i) => (to.get(i.project) === i.project ? i : { ...i, project: to.get(i.project)! }));
}
