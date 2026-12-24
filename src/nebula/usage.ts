import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { getState, setState } from "./store";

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

/** The other machines' reports, for the Usage view: each connected one's,
 *  asked of its server. One that can't answer keeps its last. Budgets and
 *  the bar go by this machine's (`state.usage`). */
export async function refreshElsewhere() {
  const up = Object.entries(getState().hubs).filter(([, h]) => h.state === "connected").map(([name]) => name);
  await Promise.all(
    up.map(async (name) => {
      if (asking.has(name)) return;
      asking.add(name);
      try {
        const report = await invokeOn<UsageReport>(name, "usage_report", { days: DAYS });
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

/** Mount once: keeps `state.usage` fresh — every minute while the usage view
 *  is open, every five otherwise (the sidebar shows today's usage). */
export function useUsagePolling() {
  useEffect(() => {
    void refreshUsage();
    let last = Date.now();
    const t = setInterval(() => {
      if (document.hidden) return;
      const every = getState().view === "usage" ? 60_000 : 300_000;
      if (Date.now() - last >= every) {
        last = Date.now();
        void refreshUsage();
      }
    }, 15_000);
    return () => clearInterval(t);
  }, []);
}
