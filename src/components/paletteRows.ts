// ⌘K's rows (Palette.tsx): what each one is, said on its right ("Thread ·
// observatory · 2h", "Picture · Body Sculpt · 3d", "Command"), and what ⌘↩
// does with it: a thread in a window of its own (threadWindow.ts), a file
// the threads made in its own app.
import { invoke } from "@tauri-apps/api/core";
import { IS_WEB, isPreview } from "../nebula/client";
import { flash, getState, projectOfWorktree, type State } from "../nebula/store";
import { relativeTime, statusLabel, statusReason } from "../nebula/status";
import { statusLook, type Look } from "../nebula/statusShape";
import { threadTagsOf } from "../nebula/threadtags";
import { baseName, dirName, openPreview } from "../nebula/preview";
import { openInApp } from "../nebula/openInApp";
import { MADE_WORD } from "../nebula/madeIndex";
import { madeNow } from "../nebula/madeStore";
import { machineList } from "../nebula/machines";
import { threadWindow } from "../nebula/threadWindow";
import { isRunning, type ServeStatus } from "../nebula/phoneServe";
import type { SettingEntry } from "../nebula/settingsRows";
import type { Agent } from "../nebula/types";
import { selectAgent } from "./selectAgent";

export type Group = "Do" | "Recent" | "Needs you" | "Actions" | "Quick commands" | "Tags" | "Tasks" | "Made" | "Projects" | "Settings";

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
    detail: [statusLabel(a), ...(wt && !wt.is_main ? [wt.branch] : []), ...(tags.length ? [tags.join(" ")] : [])].join(" · "),
    find: [project, ...also].filter(Boolean).join(" "),
    meta: metaLine("Thread", project, relativeTime(a.status_changed_at)),
    agentId: a.id,
    look: statusLook(a, statusReason(a)),
    run: () => selectAgent(a),
    openNew: () => void openThreadWindow(a),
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

/** Where this Mac's own page answers on the tailnet, when its server runs. */
async function servedHere(): Promise<string | null> {
  try {
    const st = await invoke<ServeStatus>("phone_serve_status");
    return isRunning(st) && st.tailscale === "ok" ? st.reachable : null;
  } catch {
    return null;
  }
}

/** `a` in a window of its own; else here, saying why. */
async function openThreadWindow(a: Agent) {
  const here = (why: string) => {
    selectAgent(a);
    flash(`Opened here: ${why}`, 6000);
  };
  if (IS_WEB || isPreview()) return here("threads get their own windows in the Mac app");
  const s = getState();
  const machine = s.machineOf[a.id] ?? null;
  const w = threadWindow(machine, machineList(s.prefs), machine ? null : await servedHere(), s.prefs.machineName || "This Mac");
  if (w.kind === "here") return here(w.why);
  await invoke("open_machine", { name: w.name, url: w.url, thread: a.id }).catch((e) => here(`its window didn't open (${e})`));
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
