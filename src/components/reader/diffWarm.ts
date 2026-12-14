// Loading the diff library ahead of a diff opening: the pointer or focus
// reaching a diff's button loads it and the file's grammar, so the coloured
// rows draw on the opening frame. Until they're ready, and for good if the
// library can't load, a diff draws as plain rows.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/tools/diffs/NativeChatDiffCard.tsx,
// src/renderer/src/components/native-chat/tools/diffs/native-chat-diff-worker-pool.ts
import { useEffect, useSyncExternalStore } from "react";

type Lib = typeof import("./diffLib");
let lib: Promise<Lib> | null = null;

/** The library, loaded once; a failed load is tried again next time. */
export function loadDiffLib(): Promise<Lib> {
  if (!lib) {
    lib = import("./diffLib");
    lib.catch(() => (lib = null));
  }
  return lib;
}

/** Each file kind by its name's ending, once its grammar is in. */
const ready = new Set<string>();
let failed = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
const kindOf = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : name;
};

/** Start loading what `path`'s diff draws with. */
export function warmDiff(path: string): void {
  const kind = kindOf(path);
  if (ready.has(kind)) return;
  loadDiffLib()
    .then((m) => m.warm(path))
    .then(
      () => {
        ready.add(kind);
        failed = false;
        tell();
      },
      () => {
        failed = true;
        tell();
      },
    );
}

/** Whether `path`'s diff can draw coloured: "plain" until it can, or when
 *  the library or its grammar couldn't load. Asks for them when shown. */
export function useDiffReady(path: string): boolean {
  useEffect(() => warmDiff(path), [path]);
  const kind = kindOf(path);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => !failed && ready.has(kind),
  );
}
