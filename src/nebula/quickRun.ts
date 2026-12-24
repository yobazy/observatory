// Sending a quick command (quickCommands.ts) to a thread, and saving the
// list. A prompt goes through the queue (queue.ts), so one sent mid-turn is
// typed in when the turn ends; terminal text goes straight in, or into the
// Read view's reply box when that's what's on screen.
import { useAppState, flash, getState, openSettings, projectOfWorktree, type State } from "./store";
import { sendInput } from "./client";
import { enqueue } from "./queue";
import { addToDraft } from "./drafts";
import { paneMode, setPaneMode, stoodIn } from "./pane";
import { savePrefs } from "./theme";
import { quickCommands, quickFor, quickRoute, type QuickCommand, type QuickSession } from "./quickCommands";
import { promptKeys } from "./typed";
import { beforeEnter, clearLimitMenu } from "./limitMenu";
import type { Agent, SessionRef } from "./types";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Whether the Read view can show `a` (TurnStrip's hasLog, or a stand-in). */
const canRead = (a: Agent) => ((a.kind === "claude" || a.kind === "codex") && !!a.session_id) || !!stoodIn(a.id);

/** The thread a session is, and the project it's in, by repo path. */
export function quickTarget(s: State, ref: SessionRef | null) {
  if (!ref) return null;
  const agent = "Agent" in ref ? s.agents[ref.Agent] : undefined;
  const wtId = agent ? agent.worktree_id : "Terminal" in ref ? s.terminals[ref.Terminal]?.worktree_id : undefined;
  if (!wtId || agent?.archived) return null;
  const session: QuickSession = agent ? "agent" : "shell";
  return { ref, agent, session, repo: projectOfWorktree(s, wtId)?.repo_path ?? null, name: agent?.name ?? "the terminal" };
}

/** The commands offered on a session, as its menu lists them. */
export function useQuickFor(ref: SessionRef | null) {
  const s = useAppState();
  const t = quickTarget(s, ref);
  return t ? quickFor(quickCommands(s.prefs), t.repo, t.session) : { project: [], every: [] };
}

/** Type `text` into a session's terminal as the queue does (deliverPrompt):
 *  the keys its CLI takes as a prompt line, then Enter on its own, and
 *  nothing at all under a usage limit's menu. */
async function typeInto(ref: SessionRef, agent: Agent | null | undefined, text: string, enter: boolean) {
  if (agent) await clearLimitMenu(agent);
  await sendInput(ref, promptKeys(agent?.kind, text));
  if (!enter) return;
  await new Promise((r) => setTimeout(r, 150));
  if (agent) await beforeEnter(agent);
  await sendInput(ref, "\r");
}

/** Send `cmd` to the session `ref`. `reading` says the Read view is what's
 *  on screen; unsaid, it's read from the pane's mode. */
export async function runQuick(cmd: QuickCommand, ref: SessionRef, reading?: boolean): Promise<void> {
  const t = quickTarget(getState(), ref);
  if (!t) return flash("Open a thread first, then send it a quick command.");
  const a = t.agent;
  const readable = !!a && canRead(a);
  const route = quickRoute(cmd, {
    session: t.session,
    reading: reading ?? (readable && paneMode() === "read"),
    alive: a?.alive ?? true,
    waiting: a?.status === "needs_feedback",
    canRead: readable,
  });
  try {
    if (route.to === "none") flash(route.why, 5000);
    else if (route.to === "send" && a) {
      const how = await enqueue(a, cmd.text);
      flash(how === "queued" ? `Queued “${cmd.name}” for ${a.name}: sent when its turn ends` : `Sent “${cmd.name}” to ${a.name}`);
    } else if (route.to === "draft" && a) {
      addToDraft(a.id, cmd.text);
      if (paneMode() !== "read") setPaneMode("read");
      flash(`“${cmd.name}” is in the reply box`);
    } else if (route.to === "type") await typeInto(ref, a, cmd.text, route.enter);
  } catch (e) {
    flash(`Couldn't send “${cmd.name}” to ${t.name}: ${errText(e)}`, 6000);
  }
}

/** Save the list, in its order. */
export function saveQuick(list: QuickCommand[]): Promise<void> {
  return savePrefs({ ...getState().prefs, quickCommands: list }).catch((e) =>
    flash(`Couldn't save quick commands: ${errText(e)}`, 6000),
  );
}

/** A command to start adding when Settings' section opens: from a menu's
 *  Add, already scoped to the project it was opened in. Taken once. */
let pendingAdd: { project?: string } | null = null;
export function takePendingAdd() {
  const p = pendingAdd;
  pendingAdd = null;
  return p;
}

/** Open Settings › Quick commands, starting a new one when `add` is given. */
export function openQuickSettings(add?: { project?: string }) {
  pendingAdd = add ?? null;
  openSettings({ tab: "Quick commands", row: "quick-commands" });
}
