import { treeName } from "./copies";
import { answersAgent, tellIfYours } from "./given";
import { oneEach } from "./itemsNow";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { getState, projectOfWorktree, waitingAgents } from "./store";
import { isQuietNow } from "./quiet";
import { allBatches } from "./batch";
import { suppressTaskNotification } from "./board";
import { findQuestion, readScreen } from "./screen";
import { isPreview } from "./client";
import { summarize, type Turn } from "./turnsummary";
import type { Agent, AgentStatus } from "./types";
import { noteTurnNumber } from "./turnCount";
import { isAssistant } from "./assistant";
import { answerIn, SAID_BY_MS } from "./answerBanner";
import { OWN_THREAD } from "./ownThread";
import { windowFocused } from "./windowsOpen";

let permitted: boolean | null = null;

async function canNotify(): Promise<boolean> {
  if (permitted === null) {
    permitted = await isPermissionGranted();
    if (!permitted) permitted = (await requestPermission()) === "granted";
  }
  return permitted;
}

/** Whether the user is already looking at this agent's terminal. */
export function isWatching(agent: Agent): boolean {
  const sel = getState().selectedSession;
  return (document.hasFocus() && !!sel && "Agent" in sel && sel.Agent === agent.id) || windowFocused(agent.id);
}

/** Whether you're in the app: its main window, or a thread's own. */
const inApp = () => document.hasFocus() || windowFocused();

function where(agent: Agent): string {
  const s = getState();
  const project = projectOfWorktree(s, agent.worktree_id);
  const wt = s.worktrees[agent.worktree_id];
  if (!project) return "";
  return wt && !wt.is_main ? `${project.name} on ${treeName(wt)}` : project.name;
}

const clip = (s: string, n = 140) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/** What the agent wants, or what its turn did, in a line: the menu on its
 *  screen, else its log's latest turn (Claude Code or Codex). Null when neither
 *  says anything, or reading takes too long to be worth the wait. */
export async function what(agent: Agent): Promise<string | null> {
  const read = async () => {
    if (agent.status === "needs_feedback") {
      const q = findQuestion((await readScreen(agent).catch(() => null)) ?? []);
      if (q?.prompt) return clip(q.prompt);
    }
    if ((agent.kind !== "claude" && agent.kind !== "codex") || !agent.session_id) return null;
    const turn = isPreview()
      ? (await import("./mock")).mockTurn(getState(), agent.id)
      : await invoke<Turn | null>("thread_turn", { session: agent.session_id, kind: agent.kind });
    if (!turn) return null;
    noteTurnNumber(agent.id, turn.number);
    const sum = summarize(turn, getState().worktrees[agent.worktree_id]?.path ?? "", agent.status === "needs_feedback");
    if (agent.status === "needs_feedback") return sum.asking ? clip(sum.asking) : null;
    return sum.headline.length ? sum.headline.map((p) => p.text).join(" · ") : null;
  };
  const late = new Promise<null>((r) => setTimeout(() => r(null), 1500));
  return Promise.race([read().catch(() => null), late]);
}

/** What it answered, in a line. Its last words can reach the log a little
 *  after its turn shows finished, so it's read again until they have. */
async function answered(agent: Agent): Promise<string | null> {
  const { readLog } = await import("./leadCalls");
  for (const until = Date.now() + SAID_BY_MS; ; await new Promise((r) => setTimeout(r, 1000))) {
    const log = await Promise.race([readLog(agent).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
    const said = answerIn(log);
    if (said || Date.now() > until) return said;
  }
}

export async function onStatusChanged(agent: Agent, from: AgentStatus) {
  // The main window's to say, not a thread's own window as well.
  if (OWN_THREAD) return;
  updateBadge();
  if (agent.archived || isWatching(agent) || isQuietNow()) return;
  // A Dispatch batch's sessions report once, as a batch (batchRunner.ts),
  // except when one is waiting on you.
  if (suppressTaskNotification(agent.id, agent.status, allBatches())) return;

  // What it did for another agent is that agent's to read (S194).
  if (answersAgent(getState(), agent)) return tellIfYours(agent, from, onStatusChanged);

  let title: string | null = null;
  if (agent.status === "needs_feedback")
    title = getState().limits[agent.id] ? `${agent.name} hit its usage limit` : `${agent.name} is waiting on you`;
  // A finished turn only earns a banner when the app is in the background.
  else if (agent.status === "finished" && from === "running" && !inApp())
    title = `${agent.name} finished`;
  else if (agent.status === "terminated") title = `${agent.name} stopped with an error`;
  if (!title || !(await canNotify())) return;

  // The assistant's is its answer, not that it read a file to get there.
  const answer = agent.status === "finished" && isAssistant(projectOfWorktree(getState(), agent.worktree_id) ?? undefined) ? await answered(agent) : null;
  // You may have come back while it was read.
  if (agent.status === "finished" && (inApp() || isWatching(agent) || isQuietNow())) return;
  if (answer) return sendNotification({ title: `${agent.name} answered`, body: answer });
  const said = await what(agent);
  const place = where(agent);
  sendNotification({ title, body: said ? (place ? `${said}\n${place}` : said) : place });
}

/** A banner of the app's own (a budget crossed), hushed in quiet hours. */
export async function notify(title: string, body: string) {
  if (isQuietNow() || !(await canNotify())) return;
  sendNotification({ title, body });
}

export function updateBadge() {
  if (OWN_THREAD) return;
  const count = oneEach(getState(), waitingAgents(getState())).length;
  try {
    getCurrentWindow()
      .setBadgeCount(count > 0 ? count : undefined)
      .catch(() => {});
  } catch {
    // Badges are best-effort: some platforms (and the browser preview) have none.
  }
}
