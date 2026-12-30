// References only. A workspace never contains page data, file contents or
// a webview handle. Opening a reference is always a user's explicit action.
import type { PreviewFile } from "./preview";
import type { Workspace } from "./workspaces";

export type WorkspaceItem = { kind: "site"; url: string } | { kind: "file"; path: string; machine: string | null };

export function siteItem(value: string): WorkspaceItem | null {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password) return null;
    return { kind: "site", url: url.href };
  } catch {
    return null;
  }
}

export function itemOfPreview(file: PreviewFile): WorkspaceItem | null {
  if (file.kind === "web") return siteItem(file.page?.url || file.page?.target || "");
  return file.path.startsWith("/") ? { kind: "file", machine: file.machine ?? null, path: file.path } : null;
}

export const itemKey = (item: WorkspaceItem) => item.kind === "site" ? item.url : JSON.stringify([item.machine, item.path]);
export const itemLabel = (item: WorkspaceItem) => item.kind === "site" ? new URL(item.url).host : item.path.slice(item.path.lastIndexOf("/") + 1);
export const itemLocation = (item: WorkspaceItem) => item.kind === "site" ? item.url : item.path;

export function readItems(raw: unknown, machine: string | null): WorkspaceItem[] {
  const items = new Map<string, WorkspaceItem>();
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== "object") continue;
    let item: WorkspaceItem | null = null;
    if (r.kind === "site" && typeof r.url === "string") item = siteItem(r.url);
    if (r.kind === "file" && r.machine === machine && typeof r.path === "string" && r.path.startsWith("/") && !r.path.includes("\0")) {
      item = { kind: "file", path: r.path, machine };
    }
    if (item) items.set(itemKey(item), item);
  }
  return [...items.values()];
}

export function setItem(list: Workspace[], id: string, item: WorkspaceItem, keep: boolean, at: number): Workspace[] {
  const ws = list.find((w) => w.id === id);
  if (!ws || !readItems([item], ws.machine).length) return list;
  const before = ws.items ?? [];
  const rest = before.filter((i) => itemKey(i) !== itemKey(item));
  if (keep === (rest.length !== before.length)) return list;
  return list.map((w) => w === ws ? { ...ws, at, items: keep ? [...before, item] : rest } : w);
}

// The dock belongs to the current tab, never to every project in the window.
export type Dock = { workspace: string; size: "away" | "side" | "wide" };
export function dockSize(dock: Dock | undefined, workspace: string | undefined, inspector: boolean) {
  if (dock && dock.workspace !== workspace) return "away";
  if (!workspace) return null;
  return inspector ? "away" : dock?.size ?? "side";
}

/** The dock once the thread it's beside moves from workspace `was` to `now`:
 *  along with it, or let go with none, so what's open is never left hidden. */
export const redocked = (dock: Dock, was: string | undefined, now: string | undefined): Dock | undefined =>
  dock.workspace !== was || was === now ? dock : now ? { ...dock, workspace: now } : undefined;
