// ⌘K's rows (Palette.tsx): what each one is, said on its right ("Thread ·
// observatory · 2h", "Picture · Body Sculpt · 3d", "Command"), and what ⌘↩
// does with it: a thread in a window of its own (threadWindows.ts), a file
// the threads made in its own app.
import { treeName } from "../nebula/copies";
import { IS_WEB, isPreview } from "../nebula/client";
import { flash, projectOfWorktree, type State } from "../nebula/store";
import { threadLabel } from "../nebula/standingNow";
import { relativeTime, statusReason } from "../nebula/status";
import { statusLook, type Look } from "../nebula/statusShape";
import { threadTagsOf } from "../nebula/threadtags";
import { baseName, dirName, openPreview } from "../nebula/preview";
import { openInApp } from "../nebula/openInApp";
import { MADE_WORD } from "../nebula/madeIndex";
import { madeNow } from "../nebula/madeStore";
import { openInNewTab } from "../nebula/threadTabsStore";
import { HAS_WINDOWS, openThreadWindow } from "../nebula/threadWindows";
import type { SettingEntry } from "../nebula/settingsRows";
import type { Agent } from "../nebula/types";
import { openInList, turnListTo } from "./showInList";

export type Group = "Do" | "Recent" | "Needs you" | "Actions" | "Quick commands" | "Tags" | "Tasks" | "Workspaces" | "Made" | "Projects" | "Settings";

export interface Item {
  id: string;
  group: Group;
  label: string;
  /** A setting's entry, for what its label and place don't say (its hint, other words). */
  setting?: SettingEntry;
  detail?: string;
  /** Matched along with the label and detail, but not shown there: a
   *  thread's project, which its meta says. */
  find?: string;
  /** What the row is, on its right in muted text. */
  meta: string;
  keys?: string;
  /** A task's thread, or a tag looked for across projects: what "#tag" finds. */
  agentId?: string;
  /** A thread's status shape. */
  look?: Look;
  tag?: string;
  run: () => void;
  /** ⌘↩, when it differs from ↩. */
  openNew?: () => void;
  /** ⌥↩: a thread in a tab of its own. */
  openTab?: () => void;
  /** Called on ↩ before ⌘K closes: true keeps it open and runs nothing
   *  (a "Do:" row that can't run, or one waiting for a second ↩). */
  hold?: () => boolean;
  /** Shown faint: a row that can't run. */
  muted?: boolean;
}

/** "Thread · observatory · 2h", leaving out what isn't known. */
export const metaLine = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/** `also` are more names it's found by: its reviews' (S161). */
export function taskItem(s: State, a: Agent, also: string[] = []): Item {
  const wt = s.worktrees[a.worktree_id];
  const project = projectOfWorktree(s, a.worktree_id)?.name;
  const tags = threadTagsOf(s.prefs, a.id).map((t) => `#${t}`);
  return {
    id: `task:${a.id}`,
    group: "Tasks",
    label: a.name,
    detail: [threadLabel(a), ...(wt && !wt.is_main ? [treeName(wt)] : []), ...(tags.length ? [tags.join(" ")] : [])].join(" · "),
    find: [project, ...also].filter(Boolean).join(" "),
    meta: metaLine("Thread", project, relativeTime(a.status_changed_at)),
    agentId: a.id,
    look: statusLook(a, statusReason(a)),
    run: () => openInList(a),
    // A browser page has no windows of the app's: a tab there.
    openNew: () => (HAS_WINDOWS ? void openThreadWindow(a) : openInNewTab(a)),
    openTab: () => (openInNewTab(a), turnListTo(a)),
  };
}

/** Every file the threads made, newest first: ↩ shows it in the preview,
 *  ⌘↩ in its own app. */
export function madeItems(s: State): Item[] {
  return madeNow(s).map((m) => {
    const thread = s.agents[m.thread];
    const project = thread ? projectOfWorktree(s, thread.worktree_id)?.name : undefined;
    return {
      id: `made:${m.path}`,
      group: "Made",
      label: baseName(m.path),
      detail: dirName(m.path),
      find: metaLine(MADE_WORD[m.kind], project, thread?.name),
      meta: metaLine(MADE_WORD[m.kind], project, relativeTime(m.at)),
      run: () => void openPreview([m.path], m.thread),
      openNew: () => openFileWindow(m.path),
    };
  });
}

/** `path` in the app the Mac opens it with: Preview for a picture or a PDF,
 *  the browser for a mockup. */
function openFileWindow(path: string) {
  if (IS_WEB || isPreview()) {
    void openPreview([path]);
    flash("Opened in the preview: files open in their own apps in the Mac app", 6000);
    return;
  }
  void openInApp(path);
}
