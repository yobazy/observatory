// Your week on the phone (S181): asked of the machine its metrics go to, and
// kept for Home's line, Settings' row and the page, which show the same one.
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { isOnline } from "@shared/hub/fleet";
import { readWeek, type Week, type WeekDo } from "@shared/nebula/week";
import { conn } from "@/nebula/conns";
import { useApp } from "@/nebula/store";
import { metricsHost } from "./phone";

const RUNNING_MS = 5_000;

interface WeekNow {
  host: string | null;
  week: Week | null;
  error: string | null;
}
let now: WeekNow = { host: null, week: null, error: null };
let turn = 0;
const subs = new Set<() => void>();
const onChange = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
function set(next: WeekNow) {
  now = next;
  subs.forEach((f) => f());
}

async function ask(body: WeekDo | null) {
  const host = metricsHost();
  if (!host) return;
  const mine = ++turn;
  const week = readWeek(await conn(host).invoke<unknown>("metrics_week", { body }));
  if (!week) throw new Error("That machine has an older Observatory.");
  if (mine === turn) set({ host, week, error: null });
}

export async function readWeekAgain() {
  try {
    await ask(null);
  } catch (e) {
    set({ ...now, error: e instanceof Error ? e.message : String(e) });
  }
}

/** Have it done there, and show how it is then. Throws when it couldn't be. */
export const weekDo = (body: WeekDo) => ask(body);

/** The week while `on`, read again as the app comes back and as a review runs. */
export function useWeek(on: boolean): WeekNow {
  const w = useSyncExternalStore(onChange, () => now);
  // Opened from a link, the machines are read after the page shows.
  useApp((s) => s.hosts);
  const host = metricsHost();
  const reached = useApp((s) => !!host && isOnline(s.live[host]));
  const running = w.week?.running ?? false;
  useEffect(() => {
    if (!on || !reached) return;
    void readWeekAgain();
    const sub = AppState.addEventListener("change", (s) => s === "active" && void readWeekAgain());
    return () => sub.remove();
  }, [on, reached, host]);
  useEffect(() => {
    if (!on || !reached || !running) return;
    const timer = setInterval(() => void readWeekAgain(), RUNNING_MS);
    return () => clearInterval(timer);
  }, [on, reached, running]);
  // Another machine's isn't this one's.
  return w.host === host ? w : { host, week: null, error: w.host ? null : w.error };
}
