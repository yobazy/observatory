// "Move to project…" on a thread: read what it can of the thread, write
// the brief (movebrief.ts), and open the new-task box on it, for you to pick
// the project, read it over and start. The box archives the old thread
// after, unless you keep it.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isChats } from "./chats";
import { isPreview } from "./client";
import { moveBrief } from "./movebrief";
import { mainOnly } from "./mainOnly";
import { NEEDS_YOU_REASONS } from "./needsYouWhy";
import { flash, getState } from "./store";
import { isGeminiAgent, transcriptKind } from "./gemini";
import type { Transcript } from "./transcript";
import type { Origin } from "./lineage";
import type { Agent } from "./types";

export interface MoveRequest {
  agent: Agent;
  prompt: string;
  /** What the box says the task is from. */
  from: string;
  /** The project it's going to, when that's decided already (a handoff
   *  on the map); else you pick it in the box. */
  projectId?: string;
  /** The project just made for it, which it starts in, though `projectId` is
   *  the copy of it the list shows. */
  made?: string;
  /** Who the new thread is started for (lineage.ts): under the lead it
   *  was handed to. */
  origin?: Origin;
}

/** New task's box as App opens it for a thread on the move. */
export const moveLaunch = ({ agent, prompt, from, projectId, made, origin }: MoveRequest) => ({
  worktree: null,
  handoff: { projectId: projectId ?? null, named: null, prompt, from, made },
  moving: { agentId: agent.id, name: agent.name, origin },
});

const listeners = new Set<(m: MoveRequest) => void>();
const askMove = mainOnly("move", (m: MoveRequest) => listeners.forEach((l) => l(m)));

/** Mount once (App): `open` gets each thread asked to move. */
export function useMoveRequests(open: (m: MoveRequest) => void) {
  useEffect(() => {
    listeners.add(open);
    return () => {
      listeners.delete(open);
    };
  }, [open]);
}

/** A Claude Code or Codex thread's conversation, or null when there's none to read. */
export async function readTranscript(agent: Agent): Promise<Transcript | null> {
  if (!(agent.kind === "claude" || agent.kind === "codex" || isGeminiAgent(agent)) || !agent.session_id) return null;
  try {
    return isPreview()
      ? (await import("./mock")).mockTranscript(getState(), agent.id)
      : await invoke<Transcript | null>("thread_transcript", { session: agent.session_id, from: null, kind: transcriptKind(agent) });
  } catch {
    return null;
  }
}

/** Start moving `agent`: the box opens once its brief is written, on the
 *  project in `to` when one is given. */
export async function moveThread(agent: Agent, to?: { projectId: string; origin?: Origin; made?: string }) {
  const s = getState();
  const wt = s.worktrees[agent.worktree_id];
  const project = wt ? s.projects[wt.project_id] : undefined;
  if (!wt || !project) return flash("Couldn't find the thread's checkout.");
  const t = await readTranscript(agent);
  const prompts = [...agent.recent_prompts].sort((a, b) => a.submitted_at - b.submitted_at).map((p) => p.text);
  const brief = moveBrief({ thread: agent.name, project: project.name, branch: wt.branch, path: wt.path, prompts, entries: t?.entries, chat: isChats(project) });
  const prompt = `${brief}\n\n${NEEDS_YOU_REASONS}`;
  const req: MoveRequest = { agent, prompt, from: `Moving ${agent.name} from ${project.name}`, ...(to ?? {}) };
  askMove(req);
}
