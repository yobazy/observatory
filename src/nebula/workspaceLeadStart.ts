// Starting a workspace's lead (workspaceLead.ts), when you press Start lead.
import { createAgent } from "./actions";
import { readSettings } from "./client";
import { leadAgents, newLeadRun } from "./leadModel";
import { settingsFor } from "./settingsFor";
import { getState } from "./store";
import { leadNote, leadOf, leadStartPrompt, leadThreadName, ledBy } from "./workspaceLead";
import { projectOf } from "./workspaces";
import { changeWorkspaces, workspaceNow } from "./workspaceStore";

const starting = new Set<string>();

/** A new thread that leads `id`, in place of `instead`, which stays in it as
 *  an ordinary one; its id. Throws when it didn't start. */
export async function startWorkspaceLead(id: string, instead?: string): Promise<string> {
  if (starting.has(id)) throw new Error("Its lead is starting already");
  starting.add(id);
  try {
    const s = getState();
    const w = workspaceNow(id);
    if (!w) throw new Error("This workspace isn't here any more");
    const had = leadOf(s, w);
    // Another window was quicker.
    if (had && had.id !== instead) return had.id;
    const project = projectOf(s, w);
    const trees = Object.values(s.worktrees).filter((t) => t.project_id === project?.id);
    const tree = trees.find((t) => t.is_main) ?? trees[0];
    if (!project || !tree) throw new Error("Its project isn't here right now");
    const settings = await settingsFor(tree.id, await readSettings());
    if (!leadAgents(settings).length) throw new Error("A lead runs on Claude or Codex. Turn one on in Settings › Agents");
    const { kind, model, effort } = newLeadRun(settings);
    const thread = await createAgent({
      worktree: tree.id,
      kind,
      settings,
      prompt: leadStartPrompt(w, project.name, leadNote(s, { ...w, lead: undefined })),
      // As a project's lead: a chat that stays, so nothing about checks or closing.
      preset: { name: "Lead", kind, model: model || null, effort: effort || null },
      name: leadThreadName(w),
      select: false,
    });
    if (!thread) throw new Error("The lead didn't start");
    if (!(await changeWorkspaces((list) => ledBy(list, id, thread, Date.now())))) throw new Error("The lead started, but the workspace couldn't be saved. Pick it here and try again");
    return thread;
  } finally {
    starting.delete(id);
  }
}
