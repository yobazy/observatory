// Your week on the desktop and the web (S181): asked of the machine that
// holds the metrics, for Metrics, Home and Settings, which show the same one.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { whenPrefsIn } from "./landed";
import { metricsHub, metricsOn } from "./metricsDesktop";
import { getState } from "./store";
import { readWeek, type Week, type WeekDo } from "./week";

/** While a review runs, and else: Home stays open for hours. */
const RUNNING_MS = 5_000;
const EVERY_MS = 10 * 60_000;

export interface WeekNow {
  week: Week | null;
  error: string | null;
}

let now: WeekNow = { week: null, error: null };
let asked = 0;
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

async function ask(body: WeekDo | null): Promise<void> {
  const turn = ++asked;
  // Shown at once: a second one ticked before the answer keeps the first.
  if (body?.do === "set" && now.week) set({ ...now, week: { ...now.week, settings: body.settings } });
  const week = readWeek(await invoke<unknown>("metrics_week", { body, hub: metricsHub(getState().prefs)?.url ?? null }));
  if (!week) throw new Error("The machine that keeps your metrics has an older Observatory");
  // One asked for since has what's newer.
  if (turn === asked) set({ week, error: null });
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
  const running = w.week?.running ?? false;
  useEffect(() => {
    readWeekAgain();
  }, []);
  useEffect(() => {
    const timer = setInterval(readWeekAgain, running ? RUNNING_MS : EVERY_MS);
    return () => clearInterval(timer);
  }, [running]);
  return w;
}
