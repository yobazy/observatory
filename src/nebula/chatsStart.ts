// Starting a chat (chats.ts) from the app: its folder is made the first time,
// on the assistant's machine when that's reached, so chats go on with the Mac
// shut and are on the phone too, else on this Mac.
import { useSyncExternalStore } from "react";
import { createAgent } from "./actions";
import { assistantWhere } from "./assistantHere";
import { withChatLine } from "./chatLine";
import { chatsFolder, isChats } from "./chats";
import { addProjectOn, homeFolderOn, invokeOn } from "./hubs";
import { LAUNCH } from "./launch";
import { openWhenThere } from "./quickEntryBridge";
import { setSidebarPrefs } from "./sidebarLayout";
import { focusedCard, setCard } from "./splits";
import { updateArrangement } from "./splitsStore";
import type { Picked } from "./startModel";
import { getState, setState, subscribe, type State } from "./store";
import type { AgentKind, AgentPreset, Project, Worktree } from "./types";
import { isPreview } from "./client";

/** The machine a new chat runs on; null for this Mac. */
export function chatMachine(s: State = getState()): string | null {
  const at = assistantWhere(s);
  return at.state === "on" ? at.machine : null;
}

const projectOn = (s: State, machine: string | null): Project | undefined => Object.values(s.projects).find((p) => isChats(p) && (s.machineOf[p.id] ?? null) === machine);
const checkoutOf = (s: State, project: string): Worktree | undefined => Object.values(s.worktrees).find((w) => w.project_id === project);

/** The project's checkout, once nebula has said it exists. */
function checkout(project: string, waitMs = 15_000): Promise<Worktree> {
  const now = checkoutOf(getState(), project);
  if (now) return Promise.resolve(now);
  return new Promise((done, fail) => {
    const off = subscribe(() => {
      const w = checkoutOf(getState(), project);
      if (!w) return;
      end();
      done(w);
    });
    const timer = setTimeout(() => (end(), fail(new Error("The folder for chats didn't open. Try again."))), waitMs);
    const end = () => (off(), clearTimeout(timer));
  });
}

/** Being made, by machine: two chats sent together share one folder. */
const making = new Map<string | null, Promise<string>>();

async function make(machine: string | null): Promise<string> {
  const home = await homeFolderOn(machine);
  if (!home) throw new Error(`Couldn't find the home folder on ${machine ?? "this Mac"}.`);
  return addProjectOn(machine, chatsFolder(home), true, "Chats");
}

async function placeOn(machine: string | null): Promise<Worktree> {
  const there = projectOn(getState(), machine);
  if (there) return checkout(there.id);
  const going = making.get(machine) ?? make(machine).finally(() => making.delete(machine));
  making.set(machine, going);
  return checkout(await going);
}

/** Start a chat on `text` and open it. */
export async function startChat(text: string, how: { machine: string | null; kind: AgentKind; preset?: AgentPreset; model?: Picked; settings: Record<string, unknown> }): Promise<void> {
  const at = await placeOn(how.machine);
  // The app's own folder: its trust question would hold up the first words.
  const step = LAUNCH[how.kind].preflightTrust;
  if (step && !isPreview()) await invokeOn(how.machine, "trust_folder", { step, folder: at.path, roots: [at.path] }).catch((e) => console.warn(`[trust] ${at.path}: ${e}`));
  const id = await createAgent({ worktree: at.id, kind: how.kind, preset: how.preset, settings: how.settings, launch: how.model, prompt: withChatLine(text), care: "standard", select: false });
  if (!id) throw new Error("The daemon didn't return the new chat.");
  setSidebarPrefs({ page: "chats" });
  // Custom agents handle replies in the terminal. Other chats open for reading.
  updateArrangement(at.id, (a) => setCard(a, focusedCard(a).id, { view: how.kind === "custom" ? "terminal" : "read" }));
  openWhenThere(id);
}

// ---- Home's box: a task, or a chat ----

let chatting = false;
const subs = new Set<() => void>();

/** Whether a chat was picked for Home's box, whatever its words say. It stays
 *  with them, and they're gone by again once they've gone. */
export const useChatting = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => chatting,
  );

export function setChatting(on: boolean) {
  if (chatting === on) return;
  chatting = on;
  subs.forEach((f) => f());
}

/** Home, with its box ready for a new chat. */
export function newChat() {
  setChatting(true);
  setState({ view: "home" });
}
