// What can stay open beside a conversation. Keys describe the source, never
// the position on the shelf. Keep only references in device storage.
import { partsOf, type Part } from "./replyBlocks.ts";
import { readCard } from "./replycard.ts";
import { runPlan, type Plans, type Todo } from "./readerTodos.ts";
import type { Entry } from "./transcript";
import type { ChangedFile } from "./readerFiles";
import { siteItem } from "./workspaceItems.ts";

export interface Work {
  id: string;
  title: string;
  source?: Entry;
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

/** Never fetch a site or open a path to populate the shelf. Keep a plan
 *  through later replies, even when the latest turn has no task updates. */
export function collectWork(entries: Entry[], plans: Plans, changes: Map<number, ChangedFile[]>, held?: number) {
  const work: Work[] = [];
  const sites = new Set<string>();
  let replies = 0,
    files = 0,
    plan = false;
  for (let i = entries.length - 1; i >= 0; i--) {
    const source = entries[i],
      n = source.n;
    if (source.kind === "steps" && !plan) {
      const tasks = runPlan(source, plans)?.list;
      if (tasks?.length) {
        work.push({ id: "tasks", kind: "plan", title: "Agent plan", tasks, source });
        plan = true;
      }
    }
    if (source.kind === "claude" && source.text.trim() && (replies++ < 32 || n === held)) {
      const card = readCard(source.text);
      const parts = partsOf(source.text);
      const pictures = new Map<string, string>();
      for (const [j, part] of parts.entries()) {
        if (!("block" in part)) continue;
        const b = part.block;
        if (b.kind === "shots") {
          for (const s of b.shots) pictures.set(s.path, s.caption);
        } else {
          work.push({ id: "part-" + n + "-" + j, kind: "block", source, part, title: "title" in b ? b.title || b.kind : "Next steps" });
        }
      }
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
      if (card.videos.length) work.push({ id: "movie-" + n, kind: "movie", title: "Video", paths: card.videos, source });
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
