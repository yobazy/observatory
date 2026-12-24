// Your week on the desktop and the web (S181): asked of the machine that
// holds the metrics, for Metrics, Home and Settings, which show the same one.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { whenPrefsIn } from "./landed";
import { metricsHub, metricsOn } from "./metricsDesktop";
import { getState, useAppState } from "./store";
import { readWeek, type Week, type WeekDo, type WeekSettings } from "./week";

/** While a review runs, and else: Home stays open for hours. */
const RUNNING_MS = 5_000;
const EVERY_MS = 10 * 60_000;

export interface WeekNow {
  week: Week | null;
  error: string | null;
}

const NONE: WeekNow = { week: null, error: null };
let now: WeekNow = NONE;
let asked = 0;
/** The machine `now` is of; "" is this one. */
let from: string | null = null;
/** The settings it last said it has: what a save that failed goes back to. */
let saved: WeekSettings | null = null;
const subs = new Set<() => void>();
const onChange = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
function set(next: WeekNow) {
  now = next;
  subs.forEach((f) => f());
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const hubNow = () => metricsHub(getState().prefs)?.url ?? "";

async function ask(body: WeekDo | null): Promise<void> {
  const turn = ++asked;
  const hub = hubNow();
  // What another machine answered isn't this one's to show, or to save here.
  if (from !== null && from !== hub) {
    from = null;
    set({ week: null, error: null });
    if (body) {
      readWeekAgain();
      throw new Error("Your metrics are kept on another machine now. Try again");
    }
  }
  // Shown at once: a second one ticked before the answer keeps the first.
  if (body?.do === "set" && now.week) set({ ...now, week: { ...now.week, settings: body.settings } });
  try {
    const week = readWeek(await invoke<unknown>("metrics_week", { body, hub: hub || null }));
    if (!week) throw new Error("The machine that keeps your metrics has an older Observatory");
    // One asked for since has what's newer.
    if (turn !== asked) return;
    from = hub;
    saved = week.settings;
    set({ week, error: null });
  } catch (e) {
    // Not saved, so not shown as if it were; then as it is there.
    if (body?.do === "set" && from === hub && now.week && saved) set({ ...now, week: { ...now.week, settings: saved } });
    // Refused, this page may be behind another's.
    if (body) readWeekAgain();
    throw e;
  }
}

/** Once the prefs say which machine has it. */
export const readWeekAgain = () => whenPrefsIn(() => void read());

async function read() {
  if (!metricsOn(getState().prefs)) return set({ week: null, error: null });
  try {
    await ask(null);
  } catch (e) {
    set({ ...now, error: errText(e) });
  }
}

/** Have it done there, and show how it is then. Throws when it couldn't be. */
export const weekDo = (body: WeekDo) => ask(body);

/** The week, read again when what shows it opens, and as a review runs. */
export function useWeek(): WeekNow {
  const w = useSyncExternalStore(onChange, () => now);
  const hub = metricsHub(useAppState().prefs)?.url ?? "";
  const running = w.week?.running ?? false;
  useEffect(() => {
    readWeekAgain();
  }, [hub]);
  useEffect(() => {
    const timer = setInterval(readWeekAgain, running ? RUNNING_MS : EVERY_MS);
    return () => clearInterval(timer);
  }, [running]);
  return from === null || from === hub ? w : NONE;
}
