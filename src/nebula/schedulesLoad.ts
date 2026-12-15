// Scheduled tasks (S93) in the desktop app: the machine's tasks, read from
// `schedules_list` (src-tauri schedules/) when the daemon connects and kept
// current by the `observatory://schedules` event, and the forms' saves
// passed on. The machine runs them; this shows them, and tags the threads
// they made `automation` (tags are the app's own, so it's done here). The
// browser preview shows demo tasks (mockSchedules.ts).
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isPreview } from "./client";
import { getState, subscribe, useAppState } from "./store";
import { saveTagging } from "./organize";
import { SCHEDULES_EVENT, untagged, withAutomationTags, type ScheduleListing, type ScheduledTask } from "./schedules.ts";

let listing: ScheduleListing | null = null;
/** The store's prefs before desktop.json has been read, as the tagging
 *  runner keeps it: a tag saved before then would write over the file's. */
const unloaded = getState().prefs;
const subs = new Set<() => void>();

function set(next: ScheduleListing) {
  listing = next;
  subs.forEach((f) => f());
  tagNew();
}

export const useSchedules = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => listing,
  );

/** Tag the threads the tasks made, once the daemon and the prefs have them. */
function tagNew() {
  const s = getState();
  if (!listing || !s.loaded || s.prefs === unloaded) return;
  const want = untagged(listing.tasks, s.prefs, (id) => !!s.agents[id]);
  if (want.length) void saveTagging((prefs) => withAutomationTags(prefs, want));
}

export async function loadSchedules() {
  if (isPreview()) {
    // Not through set(): the demo threads keep their tags, so the
    // preview's other views look as they did.
    listing = (await import("./mockSchedules")).mockSchedules();
    subs.forEach((f) => f());
    return;
  }
  const got = await invoke<ScheduleListing>("schedules_list").catch(() => null);
  if (got) set(got);
}

/** Mount once: reads the tasks when the daemon connects, then hears changes,
 *  and tags a run's thread once the daemon says it's there. */
export function useSchedulesWatch() {
  const connected = useAppState().link.state === "connected";
  useEffect(() => {
    if (connected) void loadSchedules();
  }, [connected]);
  useEffect(() => {
    if (isPreview()) return;
    const off = listen<ScheduleListing>(SCHEDULES_EVENT, (e) => set(e.payload));
    let seen = { agents: getState().agents, prefs: getState().prefs };
    const unsub = subscribe(() => {
      const { agents, prefs } = getState();
      if (agents === seen.agents && prefs === seen.prefs) return;
      seen = { agents, prefs };
      tagNew();
    });
    return () => {
      void off.then((f) => f());
      unsub();
    };
  }, []);
}

const call = <T>(cmd: string, args: Record<string, unknown>) => invoke<T>(cmd, args);

export const saveSchedule = (draft: Record<string, unknown>) => call<ScheduledTask>("schedules_save", { task: draft });
export const pauseSchedule = (id: string, paused: boolean) => call<void>("schedules_pause", { id, paused });
export const runScheduleNow = (id: string) => call<void>("schedules_run_now", { id });
export const deleteSchedule = (id: string) => call<void>("schedules_delete", { id });
