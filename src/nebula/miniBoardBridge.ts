// The main window's side of the pop-out mini board (miniBoard.ts): opens
// the board window where it was last, sends it the lanes whenever the
// threads change while it's open, and opens a thread the board asks for.
import { oneEach } from "./itemsNow";
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { isPreview } from "./client";
import { getState, setState, subscribe, threadAgents } from "./store";
import { lastPrompt, statusLine, statusReason } from "./status";
import { reasonText } from "./programStatus.ts";
import { loadTriage } from "./triage";
import { boardBounds, BOUNDS_KEY, DEFAULT_BOUNDS, projectBoard, type Board, type BoardThread } from "./miniBoard.ts";

/** The lanes from the app's state now. */
export function boardNow(now = Date.now()): Board {
  const s = getState();
  const triage = loadTriage();
  const threads: BoardThread[] = oneEach(s, threadAgents(s).filter((a) => !a.archived)).map((a) => {
    const wt = s.worktrees[a.worktree_id];
    const reason = statusReason(a);
    return {
      id: a.id,
      name: a.name,
      project: (wt && s.projects[wt.project_id]?.name) ?? "",
      status: a.status,
      status_changed_at: a.status_changed_at,
      unseen: a.unseen,
      archived: a.archived,
      line: statusLine(a) ?? triage[a.id]?.need ?? lastPrompt(a),
      reason: reason ? reasonText(reason) : null,
    };
  });
  return projectBoard(threads, now);
}

/** Open the board window, or bring it forward. */
export async function openMiniBoard() {
  if (isPreview()) {
    window.open(`${location.pathname}?view=board`, "board", `width=${DEFAULT_BOUNDS.width},height=${DEFAULT_BOUNDS.height}`);
    return;
  }
  let saved = null;
  try {
    saved = boardBounds(JSON.parse(localStorage.getItem(BOUNDS_KEY) ?? "null"));
  } catch {
    // Opens at its default size.
  }
  await invoke("open_board", saved ?? { x: null, y: null, ...DEFAULT_BOUNDS });
}

/** Open a thread the board (or Quick entry) asked for, in front. */
export function openThread(agentId: string) {
  const s = getState();
  const a = s.agents[agentId];
  if (!a) return;
  const projectId = s.worktrees[a.worktree_id]?.project_id;
  setState({ view: "sessions", selectedSession: { Agent: agentId }, ...(projectId ? { selectedProject: projectId } : {}) });
  void invoke("show_main_window").catch(() => {});
}

/** Mount once, in the main window. */
export function useMiniBoardBridge() {
  useEffect(() => {
    if (isPreview()) return;
    let open = false;
    let last = "";
    let timer: ReturnType<typeof setTimeout> | null = null;
    const publish = () => {
      timer = null;
      if (!open) return;
      const board = boardNow();
      const key = JSON.stringify({ ...board, at: 0 });
      if (key === last) return;
      last = key;
      void emitTo("board", "board://snapshot", board).catch(() => {});
    };
    const soon = () => {
      if (open && !timer) timer = setTimeout(publish, 400);
    };
    const offs = [
      listen("board://hello", () => {
        open = true;
        last = "";
        publish();
      }),
      listen("board://bye", () => {
        open = false;
      }),
      listen<{ agentId: string }>("board://open", (e) => openThread(e.payload.agentId)),
      // The menu bar's "Mini board" (tray.rs).
      listen("nebula://open-board", () => void openMiniBoard().catch(() => {})),
    ];
    const offStore = subscribe(soon);
    // A board left open from before this window reloaded says hello again,
    // asked once this side is listening for it.
    void Promise.all(offs)
      .then(() => emitTo("board", "board://ping", {}))
      .catch(() => {});
    return () => {
      offStore();
      if (timer) clearTimeout(timer);
      offs.forEach((p) => void p.then((off) => off()));
    };
  }, []);
}
