// The phone's Home (S172): the words in its box and the tasks it has sent
// (the shared homeOut.ts), kept on the phone until they've started. Leaving
// the tab doesn't stop one that's held, and putting the phone away starts
// it at once: iOS stops the app's timers.
import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import type { AgentKind } from "@shared/nebula/types";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import { withChatLine } from "@shared/nebula/chatLine";
import type { Picked } from "@shared/nebula/startModel";
import { HomeOut, putBack, readKept, type Out } from "@shared/nebula/homeOut";
import { haptic } from "@/lib/haptics";
import { rowsBack, rowsToKeep } from "./homeKept";
import { cancelWait, there, untilThere } from "./startWait";
import { beforeAway } from "./beforeAway";
import { usedHost } from "./boot";
import { chatPlace, keptChat } from "./chatPlace";
import { chatDeps } from "./chatDeps";
import { baseFor, checkouts, freeBranch, kindsOffered, wantedBranch } from "./newTask";
import type { Location } from "./projectGroups";
import { threadHref } from "./routes";
import { StartError, startTask } from "./startTask";
import { startDeps } from "./startDeps";
import { getApp, liveOf } from "./store";
import { afterStart } from "./taskMemory";
import { updateTaskMemory } from "./useTaskMemory";
import { toast } from "./toast";

export type HomeHow = TaskHow | ChatHow;

/** What it starts on. */
interface On {
  /** The agent; null for that machine's default. */
  kind: AgentKind | null;
  /** A model and effort for this one only. */
  picked?: Picked;
  /** Those in words, once known: "Opus 5.6 · high". */
  on?: string;
}

/** A chat of its own, in no project (`@shared/nebula/chats`). */
export interface ChatHow extends On {
  chat: true;
  at: Pick<Location, "hostId" | "hostName">;
  text: string;
}

export interface TaskHow extends On {
  chat?: undefined;
  at: Location;
  /** What the thread is told: the words, without "in storefront," first. */
  text: string;
  fresh: boolean;
  /** A worktree made for it already, by a start that then failed. */
  tree?: string;
  /** The one that was being made as the connection went. */
  branch?: string;
}

/** The agent asked for when that machine has it on; else its default, and not
 *  on a model that was another agent's. */
function runOn(settings: Record<string, unknown>, kind: AgentKind | null, picked?: Picked) {
  const has = kindsOffered(settings);
  return kind && !has.includes(kind) ? { kind: has[0] } : { kind: kind ?? has[0], picked };
}

const KEY = "observatory.home";
let draft = "";
/** Its words were picked to be a chat, in no project. Kept with them. */
let chatting = false;
/** The phone's copy is as things stand. */
let written: Promise<unknown> = Promise.resolve();
let read = false;
const subs = new Set<() => void>();

function save() {
  subs.forEach((f) => f());
  // Until the stored copy is read, writing would lose it.
  if (!read) return;
  written = AsyncStorage.setItem(KEY, JSON.stringify({ draft, chatting, rows: rowsToKeep(homeOut.current) })).catch(() => {});
}

void AsyncStorage.getItem(KEY).then(
  (raw) => {
    const was = readKept(raw);
    read = true;
    if (was) {
      // Words of a brain dump never come back as a task.
      if (!draft) chatting ||= keptChat(raw);
      draft = draft ? putBack(draft, was) : was;
    }
    save();
    const rows = rowsBack(raw, Date.now());
    if (rows.length) homeOut.restore(rows);
  },
  () => {
    read = true;
  },
);

export function setHomeDraft(text: string) {
  draft = text;
  save();
}

export const homeDraft = () => draft;
export const useHomeDraft = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => draft,
    () => draft,
  );

export function setChatting(on: boolean) {
  if (chatting === on) return;
  chatting = on;
  save();
}
export const useChatting = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => chatting,
    () => chatting,
  );

let showing = false;
/** The tab is the one on screen: its rows say how each start went. */
export const homeShowing = (on: boolean) => void (showing = on);

/** Take back one that waits for its machine; too late, it's starting. */
export function takeBackWaiting(id: string) {
  if (cancelWait(id)) undoHome(id);
}

/** Wait for its machine, its row saying so. Kept as starting before anything
 *  is asked: closed from here on, it isn't started a second time. */
async function reached(id: string, hostId: string) {
  if (!there(hostId)) {
    homeOut.change(id, { waits: true });
    await untilThere(id, hostId);
    homeOut.change(id, { waits: undefined });
  }
  await written;
}

/** A worktree made for a task that then didn't start, its words back in the
 *  box: the next one there starts in it, rather than leave it behind. */
let spare: { hostId: string; projectId: string; tree: string } | null = null;

const treesOn = (hostId: string) => Object.values(liveOf(getApp(), hostId).world.worktrees);

/** Seconds it's looked for. */
const LOOKS = 8;
/** How often a connection may go on the way before it's a failure. */
const TRIES = 3;

/** The worktree on `branch`, given a moment: its machine may still be making it. */
async function treeOn(at: Location, branch: string): Promise<string | null> {
  for (let i = 0; ; i++) {
    const t = treesOn(at.hostId).find((w) => w.project_id === at.projectId && w.branch === branch);
    if (t || i === LOOKS) return t?.id ?? null;
    await new Promise((r) => setTimeout(r, 1_000));
  }
}

/** Start a task's thread. The connection going before the agent is asked for
 *  (the phone put away while a worktree is made) isn't a failure: it goes on
 *  once the machine is back, in the worktree it was making. */
async function startIn(id: string, how: TaskHow) {
  const { at, text, fresh, kind, picked } = how;
  const main = checkouts(treesOn(at.hostId), at.projectId).find((t) => t.is_main);
  const inMain = !fresh && main ? main.id : null;
  let tree = how.tree ?? null;
  if (!inMain && !tree && spare?.hostId === at.hostId && spare.projectId === at.projectId) tree = spare.tree;
  const busy = Object.values(liveOf(getApp(), at.hostId).world.agents).some((a) => a.worktree_id === tree);
  if (tree && (busy || !treesOn(at.hostId).some((w) => w.id === tree))) tree = null;
  spare = null;
  let branch: string | null = how.branch ?? null;
  for (let tries = 1; ; tries++) {
    if (branch && !tree) tree = await treeOn(at, branch);
    const into = inMain ?? tree;
    try {
      const started = await startTask(
        {
          hostId: at.hostId,
          hostName: at.hostName,
          settings: null,
          branches: into ? [] : null,
          repo: at.path,
          what: (settings, local) => ({
            project: at.projectId,
            where: into ? { worktree: into } : { branch: (branch ??= freeBranch(wantedBranch(text, ""), treesOn(at.hostId), at.projectId, local)), base: baseFor(settings, null) },
            run: runOn(settings, kind, picked),
            prompt: text,
          }),
        },
        startDeps(at.hostId),
      );
      return { started, inMain };
    } catch (e) {
      if (!(e instanceof StartError)) throw e;
      tree = e.worktree ?? tree;
      // Kept with it: iOS may close the app while it waits.
      const making = e.dropped && branch;
      if (tree || making) homeOut.change(id, { how: { ...how, ...(tree ? { tree } : {}), ...(making ? { branch: making } : {}) } });
      if (!e.dropped || tries === TRIES) throw e;
      await reached(id, at.hostId);
    }
  }
}

export const homeOut = new HomeOut<HomeHow>({
  async start({ id, how, where }) {
    await reached(id, how.at.hostId);
    if (how.chat) return startChat(how);
    const { at, kind } = how;
    const { started, inMain } = await startIn(id, how);
    if (!("thread" in started)) throw new Error("It opened a terminal instead.");
    haptic.ok();
    usedHost(at.hostId);
    if (kind && started.run !== kind) toast(`${KIND_LABEL[kind]} isn't on ${at.hostName}, so it started on ${KIND_LABEL[started.run]}`, 6_000);
    void updateTaskMemory((m) => afterStart(m, { hostId: at.hostId, projectId: at.projectId }, { where: inMain ? "main" : "new", run: started.run }, Date.now()));
    if (!showing) toast(`Started ${started.name} in ${where}`, 6_000, false, { label: "Open", run: () => router.push(threadHref(at.hostId, started.thread)) });
    return { thread: started.thread, note: "" };
  },
  opened(o, thread) {
    // Gone elsewhere while it started: its row on Home opens it.
    if (!showing) return;
    homeOut.dismiss(o.id);
    router.push(threadHref(o.how.at.hostId, thread));
  },
  failed(o, why) {
    haptic.warn();
    if (!showing) toast(o.maybe ? `May have started in ${o.where}. ${why}` : `Didn't start in ${o.where}: ${why}`, 6_000, false, { label: "Home", keep: true, run: () => router.dismissTo("/") });
  },
  keep() {
    save();
  },
  after(ms, f) {
    const t = setTimeout(f, ms);
    return () => clearTimeout(t);
  },
});

async function startChat({ at, text, kind: run, picked }: ChatHow) {
  const { settings, kind, worktree, project, path } = await chatPlace(at, chatDeps(at.hostId), run);
  const started = await startTask(
    { hostId: at.hostId, hostName: at.hostName, settings, branches: [], repo: path, what: () => ({ project, where: { worktree }, run: { kind, picked: !run || kind === run ? picked : undefined }, prompt: withChatLine(text) }) },
    startDeps(at.hostId),
  );
  if (!("thread" in started)) throw new Error("It opened a terminal instead.");
  haptic.ok();
  usedHost(at.hostId);
  if (!showing) toast("Started the chat", 6_000, false, { label: "Open", run: () => router.push(threadHref(at.hostId, started.thread)) });
  return { thread: started.thread, note: "" };
}

beforeAway(() => homeOut.hurry());

export const useHomeOut = (): readonly Out<HomeHow>[] => useSyncExternalStore(homeOut.subscribe, () => homeOut.current, () => homeOut.current);

/** Take one back into the box, by Undo or after it failed. */
export function undoHome(id: string) {
  const how = homeOut.current.find((o) => o.id === id)?.how;
  const chat = !!how?.chat;
  const text = homeOut.takeBack(id);
  if (text === null) return;
  if (how && !how.chat && how.tree) spare = { hostId: how.at.hostId, projectId: how.at.projectId, tree: how.tree };
  // Into an empty box it's what it was; beside other words, theirs.
  if (!draft.trim()) setChatting(chat);
  setHomeDraft(putBack(draft, text));
}
