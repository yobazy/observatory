// Saving a change to the workspaces. They're one key of the prefs file, which
// another window, or the phone, may have written since this one read it: so
// each change is worked out on what the file holds now, one at a time, and
// never on a list that's behind. Free of the app, so its tests run under Node.
import { workspacesIn, type Workspace } from "./workspaces.ts";

export interface PrefsFile {
  /** The whole file as it is now; empty when it couldn't be read. */
  read: () => Promise<Record<string, unknown>>;
  /** What this window holds. */
  held: () => unknown;
  /** Put the file's list in this window, before a change to it is saved. */
  take: (workspaces: unknown) => void;
  save: (workspaces: Workspace[]) => Promise<void>;
}

export type Change = (list: Workspace[]) => Workspace[];

/** Applies changes in turn. Each resolves once saved, and rejects when the
 *  write failed: the window keeps such a change, and the next goes on top. */
export function workspaceWriter(file: PrefsFile): (change: Change) => Promise<void> {
  let turn: Promise<unknown> = Promise.resolve();
  let behind = false;
  const apply = async (change: Change) => {
    if (!behind) {
      const now = await file.read();
      // An empty read says nothing: the file may just not have opened.
      if (Object.keys(now).length && JSON.stringify(now.workspaces) !== JSON.stringify(file.held())) file.take(now.workspaces);
    }
    const list = workspacesIn({ workspaces: file.held() });
    const next = change(list);
    if (next === list && !behind) return;
    try {
      await file.save(next);
      behind = false;
    } catch (e) {
      behind = true;
      throw e;
    }
  };
  return (change) => {
    const done = turn.then(() => apply(change));
    turn = done.catch(() => {});
    return done;
  };
}
