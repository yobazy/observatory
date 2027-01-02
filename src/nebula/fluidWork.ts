// What can stay open beside a conversation. Keys describe the source, never
// the position on the shelf. Keep only references in device storage.
import { partsOf, type Part } from "./replyBlocks.ts";
import { checklistUpdates, listKey } from "./fluidChecklist.ts";
import { readCard } from "./replycard.ts";
import { runPlan, type Plans, type Todo } from "./readerTodos.ts";
import type { Entry } from "./transcript";
import type { ChangedFile } from "./readerFiles";
import { siteItem } from "./workspaceItems.ts";

export interface Work {
  id: string;
  title: string;
  source?: Entry;
  /** Older pins resolve to the same list, even if the order has changed. */
  replaces?: string[];
  kind: "reply" | "plan" | "picture" | "movie" | "block" | "changes" | "site" | "notes" | "workspace" | "guest";
  paths?: string[];
  captions?: string[];
  part?: Extract<Part, { raw: string }>;
  tasks?: Todo[];
  files?: ChangedFile[];
  url?: string;
}

export function heading(text: string) {
  return text
    .replace(/^[\s#>*_\x60-]+/, "")
    .split("\n")[0]
    .replace(/[*_\x60]/g, "")
    .trim()
    .slice(0, 80);
}

function movieTitle(paths: string[]) {
  const file = paths[0].split("/").pop()!;
  const name = file.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || file;
  return name[0].toUpperCase() + name.slice(1) + (paths.length > 1 ? " +" + (paths.length - 1) : "");
}

/** Never fetch a site or open a path to populate the shelf. Keep a plan
 *  through later replies, even when the latest turn has no task updates. */
export function collectWork(entries: Entry[], plans: Plans, changes: Map<number, ChangedFile[]>, held: readonly number[] = []) {
  const oldest = Math.min(...held);
  const work: Work[] = [];
  const sites = new Set<string>();
  const updates = checklistUpdates();
  const lists = new Map<string, Work>();
  let latestPlan: Todo[] | undefined;
  let replies = 0, files = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const source = entries[i],
      n = source.n;
    if (source.kind === "you") updates.note(source);
    if (source.kind === "steps" && !latestPlan) {
      const tasks = runPlan(source, plans)?.list;
      if (tasks?.length) {
        work.push({ id: "tasks", kind: "plan", title: "Agent plan", tasks, source });
        latestPlan = tasks;
      }
    }
    const reply = source.kind === "claude" && !!source.text.trim();
    const recent = reply && (replies++ < 32 || held.includes(n));
    // Even if a newer revision itself falls off the shelf, an old pin
    // must not silently go backwards. Only parse old checklist candidates.
    const revision = !recent && reply && n > oldest && /obs-checklist/i.test(source.text);
    if (recent || revision) {
      const parts = partsOf(source.text);
      const pictures = new Map<string, string>();
      for (const [j, part] of parts.entries()) {
        if (!("block" in part)) continue;
        const b = part.block;
        if (b.kind === "checklist") {
          const id = "part-" + n + "-" + j;
          const key = listKey(b);
          const newer = key && lists.get(key);
          if (newer && newer.source !== source) {
            (newer.replaces ??= []).push(id);
            if (held.includes(n) && !work.includes(newer)) work.push(newer);
            continue;
          }
          const block = updates.forList(b, latestPlan);
          const list: Work = { id, kind: "block", source, part: { ...part, block }, title: b.title || b.kind };
          if (key) lists.set(key, list);
          if (recent) work.push(list);
        } else if (revision) continue;
        else if (b.kind === "shots") {
          for (const s of b.shots) pictures.set(s.path, s.caption);
        } else {
          work.push({ id: "part-" + n + "-" + j, kind: "block", source, part, title: "title" in b ? b.title || b.kind : "Next steps" });
        }
      }
      if (revision) continue;
      const card = readCard(source.text);
      for (const path of card.images) if (!pictures.has(path)) pictures.set(path, path.split("/").pop() || path);
      if (pictures.size)
        work.push({
          id: "images-" + n,
          kind: "picture",
          source,
          title: pictures.size === 1 ? [...pictures.values()][0] : "Compare " + pictures.size + " pictures",
          paths: [...pictures.keys()],
          captions: [...pictures.values()],
        });
      if (card.videos.length) work.push({ id: "movie-" + n, kind: "movie", title: movieTitle(card.videos), paths: card.videos, source });
      for (const [j, m] of [...source.text.matchAll(/https?:\/\/[^\s<>"'\x60)\]]+/gi)].slice(0, 8).entries()) {
        const item = siteItem(m[0].replace(/[.,;!]+$/, ""));
        if (item?.kind !== "site" || sites.has(item.url) || sites.size >= 8) continue;
        sites.add(item.url);
        work.push({ id: "site-" + n + "-" + j, kind: "site", title: new URL(item.url).host, url: item.url, source });
      }
      work.push({ id: "reply-" + n, kind: "reply", title: heading(source.text) || "Reply", source });
    }
    const diff = changes.get(n);
    if (diff?.length && files++ < 8)
      work.push({
        id: "changes-" + n,
        kind: "changes",
        source,
        files: diff,
        title: diff.length === 1 ? diff[0].path.split("/").pop()! : diff.length + " changed files",
      });
  }
  return work;
}

export const matchesWork = (w: Work, id?: string) => w.id === id || (!!id && !!w.replaces?.includes(id));

export function initialWork(items: Work[]) {
  return (
    items.find(
      (i) => i.kind === "picture" || i.kind === "movie" || i.kind === "block" || i.kind === "plan" || i.kind === "changes" || i.kind === "workspace",
    ) ??
    items.find((i) => i.kind === "site") ??
    items[0]
  );
}

export function workTitle(item: Work) {
  return {
    reply: "Reply",
    plan: "Plan",
    picture: "Images",
    movie: "Video",
    block: "Interactive",
    changes: "Changes",
    site: "Website",
    notes: "Draft",
    workspace: "Plan",
    guest: "Thread",
  }[item.kind];
}
