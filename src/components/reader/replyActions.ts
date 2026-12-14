// What a reply's buttons do beyond the thread itself: keep it as a note, and
// ask the agent to ship what's left on its checkout.
import { useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../../nebula/client";
import { flash, flashSetting, getState, type State } from "../../nebula/store";
import { enqueue } from "../../nebula/queue";
import { noteFor } from "../../nebula/replyNote";
import { shipKind } from "../../nebula/git";
import { SHIP_LABEL, shipPrompt, shipWhat } from "../../nebula/actions";
import type { Agent } from "../../nebula/types";
import type { Ship } from "./Cards";

/** A reply kept as a note, in the folder picked in Settings. */
export async function saveNote(agent: Agent, text: string) {
  const st = getState();
  if (!st.prefs.notesFolder) {
    flashSetting("Pick a notes folder first, in Settings › Reading & previews", { tab: "Reading & previews", row: "notes-folder" });
    return;
  }
  const project = st.projects[st.worktrees[agent.worktree_id]?.project_id ?? ""]?.name ?? "";
  const note = noteFor(text, { thread: agent.name, project, date: new Date().toLocaleDateString("sv") });
  if (isPreview()) return flash(`Saved “${note.name}” to your notes`);
  try {
    const path = await invoke<string>("save_note", { name: note.name, text: note.body });
    flash(`Saved to ${path.split("/").pop()}`);
  } catch (e) {
    flash(`Couldn't save the note: ${e}`, 6000);
  }
}

/** What's left to ship on this thread's checkout, asked of the agent itself. */
export function useShip(git: State["git"][string] | undefined, wt: State["worktrees"][string] | undefined, agent: Agent, turnEndedAt: number | null): Ship | null {
  const shipping = useRef({ agent, turnEndedAt });
  shipping.current = { agent, turnEndedAt };
  return useMemo((): Ship | null => {
    const g = git;
    if (!g || "error" in g || !wt) return null;
    const kind = shipKind(g, wt);
    if (!kind) return null;
    const what = shipWhat(kind, g.branch ?? "this branch");
    return {
      label: SHIP_LABEL[kind],
      title: `Ask ${agent.name} to ${what}`,
      run: () => {
        const { agent: a, turnEndedAt: ended } = shipping.current;
        void enqueue(a, shipPrompt(kind, g), { turnEndedAt: ended }).then(
          (how) => flash(how === "queued" ? `Queued for ${a.name}: ${what}` : `Asked ${a.name} to ${what}`),
          () => flash(`Couldn't ask ${a.name} to ${what}`, 6000),
        );
      },
    };
  }, [git, wt, agent.name]);
}
