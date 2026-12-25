import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { budgeted } from "./budgetSpend";
import { allCards, subscribe as onCards } from "./cards";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { getState, setState, subscribe } from "./store";

export * from "./usageData";
import type { UsageReport } from "./usageData";

// ---- loading ----

const DAYS = 30;
let loading = false;
/** Asked for mid-scan (a Refresh click): scan again once this one lands. */
let again = false;

export async function refreshUsage() {
  if (loading) {
    again = true;
    return;
  }
  loading = true;
  try {
    const report = isPreview()
      ? (await import("./mock")).mockUsage()
      : await invoke<UsageReport>("usage_report", { days: DAYS });
    setState({ usage: report, usageError: null });
  } catch (e) {
    setState({ usageError: String(e) });
  } finally {
    loading = false;
  }
  if (again) {
    again = false;
    void refreshUsage();
  }
}

const asking = new Set<string>();
/** A machine that hasn't answered by then couldn't be read. */
const ANSWER_MS = 30_000;
const late = () => new Promise<never>((_, no) => setTimeout(() => no(new Error("it took too long to answer")), ANSWER_MS));

/** The other machines' reports, for the Usage view and the budgets: each
 *  connected one's, asked of its server. One that can't answer keeps its last. */
export async function refreshElsewhere() {
  const up = Object.entries(getState().hubs).filter(([, h]) => h.state === "connected").map(([name]) => name);
  await Promise.all(
    up.map(async (name) => {
      if (asking.has(name)) return;
      asking.add(name);
      try {
        const report = await Promise.race([invokeOn<UsageReport>(name, "usage_report", { days: DAYS }), late()]);
        setState((s) => ({ usageElsewhere: { ...s.usageElsewhere, [name]: { report, at: Date.now(), error: null } } }));
      } catch (e) {
        setState((s) => ({ usageElsewhere: { ...s.usageElsewhere, [name]: { report: s.usageElsewhere[name]?.report ?? null, at: s.usageElsewhere[name]?.at ?? 0, error: String(e) } } }));
      } finally {
        asking.delete(name);
      }
    }),
  );
}

/** While the Usage view is open: the other machines' reports, at once, each
 *  minute, and when one connects. */
export function useUsageElsewhere(connected: string) {
  useEffect(() => {
    if (!connected) return;
    void refreshElsewhere();
    const t = setInterval(() => !document.hidden && void refreshElsewhere(), 60_000);
    return () => clearInterval(t);
  }, [connected]);
}

const connectedNow = () => Object.entries(getState().hubs).filter(([, h]) => h.state === "connected").map(([name]) => name).join("\n");

/** Mount once: keeps `state.usage` fresh — every minute while the usage view
 *  is open, every five otherwise (the sidebar shows today's usage). The other
 *  machines' too while a budget is set, which counts them: at once when one
 *  connects, or when the first budget is set. */
export function useUsagePolling() {
  useEffect(() => {
    void refreshUsage();
    let wanted = "";
    const others = () => {
      const now = budgeted(getState().prefs, allCards()) ? connectedNow() : "";
      if (now === wanted) return;
      wanted = now;
      if (now) void refreshElsewhere();
    };
    others();
    const offs = [subscribe(others), onCards(others)];
    let last = Date.now();
    const t = setInterval(() => {
      if (document.hidden) return;
      const every = getState().view === "usage" ? 60_000 : 300_000;
      if (Date.now() - last >= every) {
        last = Date.now();
        void refreshUsage();
        if (wanted) void refreshElsewhere();
      }
    }, 15_000);
    return () => {
      offs.forEach((f) => f());
      clearInterval(t);
    };
  }, []);
}
