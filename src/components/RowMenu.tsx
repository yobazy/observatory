import { treeName } from "../nebula/copies";
import { copyCommit } from "../nebula/copyName.ts";
import { useCallback, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview, request, tailOutput } from "../nebula/client";
import { IS_WEB } from "../web/platform";
import { withoutAddedLine } from "../nebula/addedLines";
import { copyThreadLink } from "../web/threadLink";
import { useIsPhone } from "../web/phone";
import { OWN_THREAD } from "../nebula/ownThread";
import { openInNewTab, opensAt } from "../nebula/threadTabsStore";
import { HAS_WINDOWS, openThreadWindow } from "../nebula/threadWindows";
import { enqueue, isIdle } from "../nebula/queue";
import { needsForce } from "../nebula/actions";
import { ANSI } from "../nebula/pathtext";
import { NoRunCommand, runTerminal, startRun, stopRun } from "../nebula/runs";
import { flash, flashSetting, getState, setState } from "../nebula/store";
import { attempt } from "../nebula/attempt";
import { archiveItem, busyIn, wholeOf, wholeOfAll } from "../nebula/itemActions";
import type { Agent, AgentKind, TerminalTab, Worktree } from "../nebula/types";
import { ContextMenu, type MenuItem } from "./Menu";
import { openLink, RunSetupDialog } from "./Run";
import { openReview } from "../nebula/diff";
import { ConfirmDialog, TextDialog, type ConfirmDialogSpec, type TextDialogSpec } from "./Dialogs";
import { isActive, isPinned, moveTask, setTaskPriority, showsFlag, toggleActive, toggleFlag, unpinAll, unpinTask } from "../nebula/organize";
import { nothingToReview, threadMenuItems, type ThreadAct, type ThreadFacts } from "../nebula/threadMenu";
import { writeClipboard } from "../nebula/clipboard";
import { priorityLabel, type Priority } from "../nebula/priority";
import { careDefaultLabel, careLabel, careOf } from "../nebula/care";
import { threadCare } from "../nebula/threadCare";
import { TaskColorDialog, ThreadTagsDialog } from "./Organize";
import { CareDialog } from "./Care";
import { selectAgent } from "./selectAgent";
import { showInList } from "./showInList";
import { moveThread } from "../nebula/moveThread";
import { continueReason } from "../nebula/continueThread";
import { loadStuck } from "../nebula/stuck";
import { ContinueDialog, type ContinueAsk } from "./Continue";
import { NoteDialog, noteLabel } from "./BranchNote";
import { noteOf } from "../nebula/branchNotes";
import { isDetached } from "../nebula/branches";
import { askWorkspace, canLinkThread, workspaceFor } from "../nebula/workspaceStore";

export type Seed = { task: string; kind: AgentKind; gemini?: { model: string | null } };

type Dialog =
  | TextDialogSpec
  | ConfirmDialogSpec
  | { kind: "run-setup"; worktree: Worktree }
  | { kind: "task-color"; agent: Agent }
  | { kind: "thread-tags"; agents: Agent[] }
  | { kind: "care"; agent: Agent }
  | ({ kind: "continue" } & ContinueAsk)
  | { kind: "note"; worktree: Worktree };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const tasks = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/** Archive (or unarchive) several tasks at once, saying how many failed. */
export async function setArchived(picked: Agent[], archived: boolean) {
  // A row stands for all of its piece of work.
  // One whose review is busy stays, unless you picked that review too.
  const ids = new Set(picked.map((a) => a.id));
  const stays = archived ? picked.filter((a) => busyIn(a) && !wholeOf(a).every((t) => ids.has(t.id))) : [];
  const going = picked.filter((a) => !stays.includes(a));
  if (!going.length && stays.length) return flash(`${tasks(stays.length)} ${stays.length === 1 ? "stays" : "stay"}: a review there is busy`);
  const agents = wholeOfAll(going);
  const results = await Promise.allSettled(
    agents.map((a) => request(archived ? "ArchiveAgent" : "UnarchiveAgent", { id: a.id })),
  );
  const failed = results.filter((r) => r.status === "rejected");
  if (failed.length) flash(`Couldn't ${archived ? "archive" : "unarchive"} ${tasks(failed.length)}: ${errText((failed[0] as PromiseRejectedResult).reason)}`);
  else flash(`${archived ? "Archived" : "Unarchived"} ${tasks(going.length)}${stays.length ? `. ${stays[0].name}${stays.length > 1 ? ` and ${stays.length - 1} more stay` : " stays"}: a review there is busy` : ""}`);
}

/** Rename (auto): have Claude title the task from its prompts and the end
 *  of its terminal output, and rename it to that. */
async function autoRename(agent: Agent) {
  flash(`Naming ${agent.name}…`);
  const tail = agent.alive ? await tailOutput({ Agent: agent.id }, 32_768, null) : null;
  const output = tail
    ? new TextDecoder()
        .decode(tail.data)
        .replace(ANSI, "")
        .split(/\r?\n|\r/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join("\n")
        .slice(-4_000)
    : "";
  const prompts = agent.recent_prompts.map((p) => p.text);
  const name = isPreview()
    ? "Suggested Task Name"
    : await invoke<string>("suggest_title", { prompts, output });
  if (name === agent.name) return flash(`${agent.name} already fits`);
  await request("RenameAgent", { id: agent.id, name });
  flash(`Renamed to ${name}`);
}

/** Show a checkout in Finder, or run the project's Open command for it. */
async function openWorktree(wt: Worktree) {
  const project = getState().projects[wt.project_id];
  if (isPreview()) {
    flash(`Opened ${wt.path}`);
    return;
  }
  const ran = await invoke<boolean>("open_worktree", { path: wt.path, repo: project?.repo_path ?? wt.path });
  if (!ran) {
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    await revealItemInDir(wt.path);
    flashSetting("No Open command set, so it's shown in Finder. Set one in the project's settings.", { tab: "Projects", row: "project-open", project: wt.project_id });
  }
}

/** The right-click menus for thread, terminal and branch rows. A thread's
 *  items and their order are threadMenu.ts's. `inPlace`: the rows are under
 *  their own project, so there's nowhere to show them. */
export function useRowMenu(onDuplicate: (worktree: string, seed: Seed) => void, inPlace = false) {
  const [menu, setMenu] = useState<{ items: MenuItem[]; x: number; y: number; label: string; anchor?: Element } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const phone = useIsPhone();

  /** A thread's menu: threadMenu.ts says which items and where, this says
   *  what each does. */
  const agentItems = (a: Agent): MenuItem[] => {
    const s = getState();
    const wt = s.worktrees[a.worktree_id];
    const pins = (s.prefs.pinnedTasks?.[a.worktree_id] ?? []).filter((id) => s.agents[id] && !s.agents[id].archived);
    const row = wholeOf(a);
    const marked = (is: (t: Agent) => boolean) => row.find(is) ?? a;
    const care = careOf(s.prefs, a.id);
    const running = !!wt && !!runTerminal(s, wt.id)?.alive;
    const clean = !!wt && nothingToReview(s.git[wt.id], wt.is_main);
    const facts: ThreadFacts = {
      archived: a.archived,
      cloud: !!a.cloud_session_id,
      active: row.some((t) => isActive(s, t)),
      flagged: row.some((t) => showsFlag(s, t)),
      pinned: row.some((t) => isPinned(s, t)),
      otherPins: pins.length > 1 || (pins.length === 1 && !row.some((t) => t.id === pins[0])),
      checkout: wt
        ? { branch: treeName(wt), main: wt.is_main, machine: s.machineOf[wt.id] ?? null, running, note: noteOf(s.prefs, wt.path), clean }
        : null,
      web: IS_WEB,
      apart: { tab: !phone && !OWN_THREAD, window: HAS_WINDOWS && !phone },
      elsewhere: !inPlace && !phone && !!wt,
      hasIssue: !!a.issue_url,
      workspace: canLinkThread(wt && s.projects[wt.project_id]) ? (workspaceFor(s, a)?.name ?? null) : undefined,
      priority: (s.prefs.taskPriorities?.[a.id] as Priority | undefined) ?? null,
      care: care ? careLabel(care) : `Default (${careDefaultLabel(threadCare(s, a.id).level)})`,
    };
    const copy = (what: string, text: string) =>
      void writeClipboard(text).then(
        () => flash(`Copied ${what}`),
        (e) => flash(`Couldn't copy: ${errText(e)}`),
      );
    const prioritize = (p: Priority | null) =>
      void setTaskPriority(a.id, p).then(
        () => flash(p ? `${a.name}: ${priorityLabel(p)} priority` : `${a.name}: no priority`),
        (e) => flash(`Couldn't save the priority: ${errText(e)}`),
      );
    const acts: Record<ThreadAct, () => void> = {
      tab: () => openInNewTab(opensAt(a)),
      window: () => void openThreadWindow(opensAt(a)),
      // Opened too, so its row there is the shaded one.
      show: () => {
        if (!wt) return;
        selectAgent(a);
        showInList(wt.project_id, a.id);
      },
      prompt: () =>
        setDialog({
          kind: "text",
          title: `Send ${a.name} a prompt`,
          label: "Prompt",
          initial: "",
          multiline: true,
          submit: "Send",
          note: isIdle(a) ? undefined : `${a.name} is mid-turn: this waits in its queue and is sent when the turn ends.`,
          onSubmit: async (text) => {
            if ((await enqueue(a, text)) === "queued") flash(`Queued for ${a.name}`);
          },
        }),
      review: () => wt && openReview(wt.id),
      browser: () => void openLink(`https://claude.ai/code/${a.cloud_session_id}`),
      cloudSend: () =>
        setDialog({
          kind: "text",
          title: `Message ${a.name}`,
          label: "Message",
          initial: "",
          multiline: true,
          submit: "Send",
          onSubmit: (message) => request("SendCloudMessage", { id: a.id, message }).then(() => {}),
        }),
      // Arranging it: the desktop app's own marks, kept in its prefs.
      // A mark on one of its reviews shows on its row, and clears from here.
      active: () => void attempt(toggleActive(marked((t) => isActive(s, t)))),
      flag: () => void attempt(toggleFlag(marked((t) => showsFlag(s, t)))),
      pin: () => void attempt(facts.pinned ? unpinTask(marked((t) => isPinned(s, t))) : moveTask(a, 0)),
      unpinAll: () => void attempt(unpinAll(a.worktree_id)),
      rename: () =>
        setDialog({
          kind: "text",
          title: "Rename thread",
          label: "Name",
          initial: a.name,
          submit: "Rename",
          onSubmit: (name) => request("RenameAgent", { id: a.id, name }).then(() => {}),
          // Naming takes a model a moment: the dialog goes at once, and the
          // notice line says what it was named.
          alt: { label: "Name it for me", title: "A name from what it was asked and what it last said", free: true, onSubmit: async () => void attempt(autoRename(a)) },
        }),
      duplicate: () => onDuplicate(a.worktree_id, {
        task: withoutAddedLine(a.recent_prompts[0]?.text ?? ""), kind: a.kind,
        ...(a.custom_harness === "gemini" && { gemini: { model: a.model } }),
      }),
      move: () => void attempt(moveThread(a)),
      workspace: () => askWorkspace({ kind: "pick", thread: a.id }),
      color: () => setDialog({ kind: "task-color", agent: a }),
      tags: () => setDialog({ kind: "thread-tags", agents: [a] }),
      "priority:none": () => prioritize(null),
      "priority:urgent": () => prioritize("urgent"),
      "priority:high": () => prioritize("high"),
      "priority:low": () => prioritize("low"),
      care: () => setDialog({ kind: "care", agent: a }),
      restart: () => void attempt(request("RestartAgent", { id: a.id })),
      continue: () => setDialog({ kind: "continue", agent: a, ...(continueReason(s, loadStuck(), a) ?? { why: "asked" }) }),
      run: () =>
        wt &&
        void (running
          ? attempt(stopRun(wt.id))
          : startRun(wt.id).catch((e) => (e instanceof NoRunCommand ? setDialog({ kind: "run-setup", worktree: wt }) : flash(errText(e))))),
      openWorktree: () => wt && void attempt(openWorktree(wt)),
      note: () => wt && setDialog({ kind: "note", worktree: wt }),
      issue: () => void openLink(a.issue_url!),
      deleteWorktree: () => wt && confirmDeleteWorktree(wt, false),
      copyName: () => copy("its name", a.name),
      copyBranch: () => wt && (copyCommit(wt) ? copy("its commit", copyCommit(wt)) : copy("the branch name", wt.branch)),
      copyPath: () => wt && copy("the worktree path", wt.path),
      copyLink: () => void copyThreadLink(a),
      archive: () => void attempt(archiveItem(a)),
      unarchive: () => void attempt(Promise.all(wholeOf(a).map((t) => request("UnarchiveAgent", { id: t.id })))),
      delete: () =>
        setDialog({
          kind: "confirm",
          title: `Delete ${a.name}?`,
          message: "Its session and history go with it. Archive it instead to keep them.",
          confirm: "Delete",
          onConfirm: () => request("DeleteAgent", { id: a.id }).then(() => {}),
        }),
    };
    return threadMenuItems(facts, (act) => acts[act]());
  };

  /** What outlives the checkout: its branch, or for one on no branch,
   *  whether main already has everything it holds. */
  const keeps = (wt: Worktree) => {
    if (!isDetached(wt)) return "The branch stays.";
    const g = getState().git[wt.id];
    const own = g && !("error" in g) ? g.baseAhead : null;
    if (own === 0) return "It's on no branch, and main already has every commit in it.";
    if (own) return `It's on no branch, so its ${own === 1 ? "commit" : `${own} commits`} main lacks will be lost.`;
    return "It's on no branch, so there's no branch to keep.";
  };

  const confirmDeleteWorktree = (wt: Worktree, force: boolean) =>
    setDialog({
      kind: "confirm",
      title: `Delete the ${isDetached(wt) ? `“${treeName(wt)}”` : wt.branch} worktree?`,
      message: force
        ? "It has changes git won't drop on its own. Deleting it anyway loses them."
        : `The checkout at ${wt.path} and every session in it are removed. ${keeps(wt)}`,
      confirm: force ? "Delete anyway" : "Delete worktree",
      onConfirm: async () => {
        try {
          await request("DeleteWorktree", { id: wt.id, force });
        } catch (e) {
          // Uncommitted or unpushed work: ask again before forcing it.
          if (!force && needsForce(e)) {
            confirmDeleteWorktree(wt, true);
            return false;
          }
          throw e;
        }
      },
    });

  const terminalItems = (t: TerminalTab): MenuItem[] => [
    { label: "Open", run: () => setState({ selectedSession: { Terminal: t.id } }) },
    {
      label: "Rename…",
      run: () =>
        setDialog({
          kind: "text",
          title: "Rename terminal",
          label: "Name",
          initial: t.name,
          submit: "Rename",
          onSubmit: (name) => request("RenameTerminal", { id: t.id, name }).then(() => {}),
        }),
    },
    {
      label: "Close",
      destructive: true,
      separated: true,
      run: () =>
        setDialog({
          kind: "confirm",
          title: `Close ${t.name}?`,
          message: t.run_command ? "This stops the run command." : "Anything running in it stops.",
          confirm: "Close",
          onConfirm: () => request("CloseTerminal", { id: t.id }).then(() => {}),
        }),
    },
  ];

  /** Where a menu opens: at the pointer, or by the row for the context-menu key. */
  const at = (e: React.MouseEvent) => {
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: e.clientX || r.left + 24, y: e.clientY || r.bottom };
  };

  /** The branch header's menu, so a branch with no tasks can still be
   *  opened or deleted. */
  const worktreeItems = (wt: Worktree): MenuItem[] => {
    const items: MenuItem[] = [
      ...(IS_WEB || getState().machineOf[wt.id] ? [] : [{ label: "Open worktree", run: () => void attempt(openWorktree(wt)) }]),
      { label: "Review changes", run: () => openReview(wt.id) },
      { label: noteLabel(noteOf(getState().prefs, wt.path)), run: () => setDialog({ kind: "note", worktree: wt }) },
    ];
    if (!wt.is_main)
      items.push({
        label: "Delete worktree…",
        destructive: true,
        separated: true,
        run: () => confirmDeleteWorktree(wt, false),
      });
    return items;
  };

  const openFor = (
    e: React.MouseEvent,
    /** A branch's `extra` items lead its menu: the narrow list's ⋯ adds the
     *  buttons its head has no room for. */
    target: { Agent: Agent } | { Terminal: TerminalTab } | { Worktree: Worktree; extra?: MenuItem[] },
  ) => {
    const where = at(e);
    // A thread's row is ringed while its menu is up: among many alike, it
    // says which one Archive would take.
    if ("Agent" in target) setMenu({ items: agentItems(target.Agent), ...where, anchor: e.currentTarget, label: `${target.Agent.name} actions` });
    else if ("Worktree" in target)
      setMenu({
        items: [...(target.extra ?? []), ...worktreeItems(target.Worktree).map((it, i) => (i === 0 && target.extra?.length ? { ...it, separated: true } : it))],
        ...where,
        label: `${treeName(target.Worktree)} actions`,
      });
    else setMenu({ items: terminalItems(target.Terminal), ...where, label: `${target.Terminal.name} actions` });
  };

  /** The menu for several picked tasks: what can be done to all of them. */
  const openForMany = (e: React.MouseEvent, agents: Agent[], clear: () => void) => {
    const where = at(e);
    const live = agents.filter((a) => !a.archived);
    const gone = agents.filter((a) => a.archived);
    const items: MenuItem[] = [];
    if (live.length) items.push({ label: `Archive ${tasks(live.length)}`, run: () => void setArchived(live, true).then(clear) });
    if (gone.length) items.push({ label: `Unarchive ${tasks(gone.length)}`, run: () => void setArchived(gone, false).then(clear) });
    items.push({ label: `Tags on ${tasks(agents.length)}…`, run: () => setDialog({ kind: "thread-tags", agents }) });
    items.push({ label: "Clear selection", separated: true, run: clear });
    setMenu({ items, ...where, label: `${tasks(agents.length)} selected` });
  };

  const element = (
    <>
      {menu && <ContextMenu {...menu} onClose={close} />}
      {dialog?.kind === "text" && <TextDialog d={dialog} onClose={() => setDialog(null)} />}
      {dialog?.kind === "confirm" && <ConfirmDialog d={dialog} onClose={() => setDialog(null)} />}
      {dialog?.kind === "task-color" && <TaskColorDialog agent={dialog.agent} onClose={() => setDialog(null)} />}
      {dialog?.kind === "thread-tags" && <ThreadTagsDialog agents={dialog.agents} onClose={() => setDialog(null)} />}
      {dialog?.kind === "care" && <CareDialog agent={dialog.agent} onClose={() => setDialog(null)} />}
      {dialog?.kind === "continue" && <ContinueDialog {...dialog} onClose={() => setDialog(null)} />}
      {dialog?.kind === "note" && <NoteDialog worktree={dialog.worktree} onClose={() => setDialog(null)} />}
      {dialog?.kind === "run-setup" && (
        <RunSetupDialog
          worktree={dialog.worktree}
          onClose={() => setDialog(null)}
          onSaved={() => void attempt(startRun(dialog.worktree.id))}
        />
      )}
    </>
  );
  const deleteWorktree = (wt: Worktree) => confirmDeleteWorktree(wt, false);
  return { openFor, openForMany, deleteWorktree, element };
}
