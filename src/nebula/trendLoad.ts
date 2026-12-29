// Metrics › Over time, asked of the machine that holds the metrics, else of
// this one: both ask GitHub as you.
import { invoke } from "@tauri-apps/api/core";
import { metricsHub } from "./metricsDesktop";
import { readTrend, type Trend } from "./metricsTrend";
import { getState } from "./store";

export async function loadTrend(): Promise<Trend> {
  const hub = metricsHub(getState().prefs)?.url ?? null;
  const trend = readTrend(await invoke<unknown>("metrics_trend", { hub }));
  if (!trend) throw new Error("the machine that keeps your metrics has an older Observatory");
  return trend;
}
