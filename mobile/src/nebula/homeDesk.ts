// The phone's Home (S172): the words in its box and the tasks it has sent
// (the shared homeOut.ts), kept on the phone until they've started. Leaving
// the tab doesn't stop one that's held, and putting the phone away starts
// it at once: iOS stops the app's timers.
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import type { AgentKind } from "@shared/nebula/types";
import { HomeOut, putBack, readKept, type Out } from "@shared/nebula/homeOut";
import { haptic } from "@/lib/haptics";
import { usedHost } from "./boot";
import { baseFor, checkouts, freeBranch, kindsOffered, wantedBranch } from "./newTask";
import type { Location } from "./projectGroups";
import { threadHref } from "./routes";
import { startTask } from "./startTask";
import { startDeps } from "./startDeps";
import { getApp, liveOf } from "./store";
import { afterStart } from "./taskMemory";
import { updateTaskMemory } from "./useTaskMemory";
import { toast } from "./toast";

export interface HomeHow {
  at: Location;
  /** What the thread is told: the words, without "in storefront," first. */
  text: string;
  fresh: boolean;
  /** The agent; null for that machine's default. */
  kind: AgentKind | null;
}

const KEY = "observatory.home";
let draft = "";
let waiting: string[] = [];
let read = false;
const subs = new Set<() => void>();

function save() {
  subs.forEach((f) => f());
  // Until the stored copy is read, writing would lose it.
  if (read) void AsyncStorage.setItem(KEY, JSON.stringify({ draft, waiting })).catch(() => {});
}

void AsyncStorage.getItem(KEY).then(
  (raw) => {
    const was = readKept(raw);
    read = true;
    if (was) draft = draft ? putBack(draft, was) : was;
    save();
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

let showing = false;
/** The tab is the one on screen: its rows say how each start went. */
export const homeShowing = (on: boolean) => void (showing = on);

export const homeOut = new HomeOut<HomeHow>({
  async start({ how, where }) {
    const { at, text, fresh, kind } = how;
    const trees = () => Object.values(liveOf(getApp(), at.hostId).world.worktrees);
    const main = checkouts(trees(), at.projectId).find((t) => t.is_main);
    const inMain = !fresh && main ? main.id : null;
    const started = await startTask(
      {
        hostId: at.hostId,
        hostName: at.hostName,
        settings: null,
        branches: inMain ? [] : null,
        repo: at.path,
        what: (settings, local) => ({
          project: at.projectId,
          where: inMain ? { worktree: inMain } : { branch: freeBranch(wantedBranch(text, ""), trees(), at.projectId, local), base: baseFor(settings, null) },
          run: { kind: kind ?? kindsOffered(settings)[0] },
          prompt: text,
        }),
      },
      startDeps(at.hostId),
    );
    if (!("thread" in started)) throw new Error("It opened a terminal instead.");
    haptic.ok();
    usedHost(at.hostId);
    void updateTaskMemory((m) => afterStart(m, { hostId: at.hostId, projectId: at.projectId }, { where: inMain ? "main" : "new", run: started.run }, Date.now()));
    if (!showing) toast(`Started ${started.name} in ${where}`, 6_000, false, { label: "Open", run: () => router.push(threadHref(at.hostId, started.thread)) });
    return { thread: started.thread, note: "" };
  },
  failed(o, why) {
    haptic.warn();
    if (!showing) toast(`Didn't start in ${o.where}: ${why}`, 6_000, false, { label: "Home", keep: true, run: () => router.navigate("/") });
  },
  keep(texts) {
    waiting = texts;
    save();
  },
  after(ms, f) {
    const t = setTimeout(f, ms);
    return () => clearTimeout(t);
  },
});

AppState.addEventListener("change", (s) => {
  if (s === "background") homeOut.hurry();
});

export const useHomeOut = (): readonly Out<HomeHow>[] => useSyncExternalStore(homeOut.subscribe, () => homeOut.current, () => homeOut.current);

/** Take one back into the box, by Undo or after it failed. */
export function undoHome(id: string) {
  const text = homeOut.takeBack(id);
  if (text !== null) setHomeDraft(putBack(draft, text));
}
