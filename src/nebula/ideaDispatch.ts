// Ideas sent through Dispatch: which line of its list is which idea, whose
// project it goes in, and which ideas its tasks start (batchRunner.ts says
// which thread each became).
import { parseList, pasteList, type DispatchItem, type ParsedItem } from "./dispatch.ts";
import { isOpen, type Idea } from "./ideaList.ts";
import { retarget, type PlanTask, type RouteContext } from "./router.ts";

/** What a list line keeps of the idea it came from. */
export type FromIdea = Pick<DispatchItem, "ideaId" | "project">;

/** Ideas as a list to paste: a line each. */
export const ideaLines = (ideas: Idea[]) => ideas.map((i) => i.text.trim().replace(/\s*\n\s*/g, " ")).join("\n");

/** Which idea each item came from: by its words, else, when none was added or
 *  taken out, by its place in the list, since you can edit a line first. */
export function fromIdeas(items: ParsedItem[], ideas: Idea[]): FromIdea[] {
  const lines = ideas.map((i) => parseList(ideaLines([i]))[0]?.text);
  const used = new Set<number>();
  const take = (n: number): FromIdea | null => {
    if (n < 0 || used.has(n)) return null;
    used.add(n);
    return { ideaId: ideas[n].id, project: ideas[n].project };
  };
  const byWords = items.map((item) => take(lines.findIndex((l, n) => l === item.text && !used.has(n))));
  return byWords.map((got, n) => got ?? (items.length === ideas.length ? take(n) : null) ?? {});
}

/** The ideas not yet waiting on the list (`items`): sent, then the dialog
 *  closed, one is still there and isn't added twice. */
export const notListed = (ideas: Idea[], items: DispatchItem[]) => ideas.filter((i) => !items.some((x) => x.ideaId === i.id));

/** Add the box's text to the list, its lines matched to the ideas sent with
 *  it. Returns the ideas for the next Add to match: none once they've been
 *  added, or whatever is typed next would be taken for one of them. */
export const addLines = (text: string, sent: Idea[]): Idea[] | null => (pasteList(text, (items) => fromIdeas(items, sent)) ? [] : null);

/** Items whose idea has been started or done some other way since. */
export function alreadyStarted(items: DispatchItem[], ideas: Idea[]): Set<string> {
  const over = new Set(ideas.filter((i) => !isOpen(i)).map((i) => i.id));
  return new Set(items.filter((x) => x.ideaId && over.has(x.ideaId)).map((x) => x.id));
}

/** The router's tasks, each idea's put in the project the idea is under;
 *  `idOf` is that project's id, null when it isn't here. One the router put
 *  there itself, or in another machine's copy of it, stays as it is. */
export function inOwnProjects(tasks: PlanTask[], items: DispatchItem[], idOf: (repo: string) => string | null, same: (projectId: string, repo: string) => boolean, ctx: RouteContext): PlanTask[] {
  return tasks.map((t) => {
    const repos = new Set(items.filter((x) => x.project && t.sourceItemIds.includes(x.id)).map((x) => x.project!));
    if (repos.size !== 1) return t;
    const [repo] = repos;
    const id = idOf(repo);
    return !id || (t.target === "project" && t.projectId && same(t.projectId, repo)) ? t : retarget(t, "project", id, ctx);
  });
}

/** The ideas `task` starts. */
export const ideasOf = (task: { sourceItemIds: string[] }, items: Pick<DispatchItem, "id" | "ideaId">[]): string[] =>
  items.flatMap((x) => (x.ideaId && task.sourceItemIds.includes(x.id) ? [x.ideaId] : []));
