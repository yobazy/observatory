// A thread's files to preview (S81): what its replies name and its steps
// wrote, resolved in its checkout on its machine (`resolve_paths`), and what
// it showed with `nebula open`, each opened for preview (`open_preview`) so
// the machine serves it and the strip can show a picture's thumbnail.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Entry } from "@shared/nebula/transcript";
import { mentionsIn, threadFiles, type Kind, type ThreadFiles } from "./previewFiles";
import { useShown } from "./shownFiles";
import { conn } from "./client";
import { getApp, liveOf, useApp } from "./store";

export interface Opened {
  path: string;
  kind: Kind;
  size: number;
  modified: number;
}

const resolved = new Map<string, string | null>();
const opened = new Map<string, Opened | null>();
const at = (hostId: string, cwd: string, p: string) => `${hostId}\n${cwd}\n${p}`;

/** Open `path` for preview on `hostId` once; null when it can't be. */
export async function openFor(hostId: string, path: string): Promise<Opened | null> {
  const key = `${hostId}\n${path}`;
  if (opened.has(key)) return opened.get(key)!;
  try {
    const got = await conn(hostId).invoke<Opened>("open_preview", { path });
    opened.set(key, got);
    return got;
  } catch {
    // Refused, it can't be previewed; cut off by the connection, it's asked again.
    if (liveOf(getApp(), hostId).socket === "up") opened.set(key, null);
    return null;
  }
}

/** The files a reply names outright (its `shots` block), each as written to
 *  where it is on the thread's machine: null when it isn't there, undefined
 *  until it's known. */
export function useNamedFiles(hostId: string, agentId: string, paths: readonly string[]): Record<string, string | null | undefined> {
  const cwd = useApp((s) => {
    const world = s.live[hostId]?.world;
    return world?.worktrees[world.agents[agentId]?.worktree_id ?? ""]?.path;
  });
  const up = useApp((s) => s.live[hostId]?.socket === "up");
  const [, setVer] = useState(0);
  const list = paths.join("\n");
  useEffect(() => {
    if (!cwd || !up) return;
    let live = true;
    void (async () => {
      const todo = list.split("\n").filter((p) => !resolved.get(at(hostId, cwd, p)));
      if (todo.length) {
        const got = await conn(hostId)
          .invoke<(string | null)[]>("resolve_paths", { candidates: todo, cwd })
          .catch(() => null);
        if (!got) return;
        todo.forEach((p, i) => resolved.set(at(hostId, cwd, p), got[i] ?? null));
      }
      await Promise.all(list.split("\n").map((p) => resolved.get(at(hostId, cwd, p))).filter((p): p is string => !!p).map((p) => openFor(hostId, p)));
      if (live) setVer((v) => v + 1);
    })();
    return () => {
      live = false;
    };
  }, [hostId, cwd, up, list]);
  return Object.fromEntries(
    paths.map((p) => {
      const file = cwd ? resolved.get(at(hostId, cwd, p)) : undefined;
      // Served once it's been opened; one it won't open isn't there to show.
      const open = file ? opened.get(`${hostId}\n${file}`) : file;
      return [p, open === undefined ? undefined : open ? file : null];
    }),
  );
}

export function useThreadFiles(hostId: string, agentId: string, entries: Entry[] | undefined, cwd: string | undefined, moved?: number): ThreadFiles {
  const shown = useShown(`${hostId}/${agentId}`);
  const mentions = useMemo(() => mentionsIn(entries ?? []), [entries]);
  const [ver, setVer] = useState(0);
  const up = useApp((s) => s.live[hostId]?.socket === "up");
  // Its status moved (`moved`): a file it named before writing it may be there now.
  const was = useRef(moved);
  useEffect(() => {
    if (!cwd || !up) return;
    let live = true;
    if (was.current !== moved) {
      was.current = moved;
      for (const m of mentions) if (resolved.get(at(hostId, cwd, m.path)) === null) resolved.delete(at(hostId, cwd, m.path));
    }
    const todo = [...new Set(mentions.map((m) => m.path))].filter((p) => !resolved.has(at(hostId, cwd, p)));
    void (async () => {
      if (todo.length) {
        const got = await conn(hostId)
          .invoke<(string | null)[]>("resolve_paths", { candidates: todo, cwd })
          .catch(() => null);
        if (!got) return;
        todo.forEach((p, i) => resolved.set(at(hostId, cwd, p), got[i] ?? null));
      }
      // Open what's new, so it's served for its thumbnail and its preview.
      const paths = ([...new Set([...mentions.map((m) => resolved.get(at(hostId, cwd, m.path))), ...shown.map((s) => s.path)])].filter(Boolean) as string[]).filter((p) => !opened.has(`${hostId}\n${p}`));
      if (!todo.length && !paths.length) return;
      await Promise.all(paths.map((p) => openFor(hostId, p)));
      if (live) setVer((v) => v + 1);
    })();
    return () => {
      live = false;
    };
  }, [hostId, cwd, mentions, shown, moved, up]);
  return useMemo(() => {
    const map: Record<string, string | null | undefined> = {};
    if (cwd) for (const m of mentions) map[m.path] = resolved.get(at(hostId, cwd, m.path));
    const files = threadFiles(mentions, map, shown);
    // Only what's there to open.
    const ok = (p: string) => opened.get(`${hostId}\n${p}`) !== null;
    return { all: files.all.filter(ok), byEntry: Object.fromEntries(Object.entries(files.byEntry).map(([n, ps]) => [n, ps.filter(ok)])) };
    // `ver` says the machine has answered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, cwd, mentions, shown, ver]);
}
