// The plans' usage limits for the bottom bar (S73): read from `plan_limits`
// (src-tauri limits/) on start, when the window comes to the front, every
// 15 minutes while it shows (in front or not), and just after a window's
// reset passes, so a number from before the reset doesn't stay up; the
// server reads each provider at most once per 5 minutes however often it's
// asked, and backs off on failures. The preview (`npm run dev`) shows fixed
// limits instead.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { geminiTask } from "./gemini";
import { geminiLimits } from "./geminiLimits";
import { IS_WEB, isPreview, readSettings } from "./client";
import { nextReset, type LimitsReport, type ProviderLimits } from "./planLimits.ts";

const EVERY_MS = 15 * 60_000;
/** After a reset, before asking: the provider's clock may run a little behind. */
const AFTER_RESET_MS = 5_000;

interface Limits {
  report: LimitsReport | null;
  /** Why the last ask failed outright (no command, no server). */
  error: string | null;
  /** An ask is out. */
  busy: boolean;
}

let state: Limits = { report: null, error: null, busy: false };
const subs = new Set<() => void>();
const set = (next: Partial<Limits>) => {
  state = { ...state, ...next };
  subs.forEach((f) => f());
};

let lastAsked = 0;

// Desktop only. The user opts in by registering this exact status command.
// Reuse recent readings across focus changes until a window resets.
let lastGemini: ProviderLimits | undefined;
let due = 0;
async function readGemini() {
  const now = Date.now();
  if (IS_WEB || isPreview()) return;
  if (now < due) return lastGemini;
  due = now + 5 * 60_000;
  try {
    if (!geminiTask(await readSettings(), []).agent) return (lastGemini = undefined);
    const text = await invoke<string>("automations_status", { label: "observatory.gemini.usage" });
    lastGemini = geminiLimits(text, now, lastGemini);
    const reset = nextReset({ providers: [lastGemini] }, now);
    if (reset) due = Math.min(due, reset);
  } catch (e) {
    if (/automations\.json:|has no statusCommand|command .* not found/i.test(String(e))) return (lastGemini = undefined);
    lastGemini = geminiLimits("", now, lastGemini);
  }
  return lastGemini;
}

/** Ask for the limits; `refresh` reads afresh where the server allows. */
export async function refreshLimits(refresh = true): Promise<void> {
  if (state.busy) return;
  lastAsked = Date.now();
  set({ busy: true });
  try {
    const report = isPreview() ? (await import("./mockLimits")).mockLimits(Date.now()) : await invoke<LimitsReport>("plan_limits", { refresh });
    const native = report.providers.some((p) => p.provider === "gemini");
    const withGemini = (p?: ProviderLimits) => p ? { providers: [...report.providers, p] } : report;
    // Show the other providers immediately while the local command runs.
    if (!native) set({ report: withGemini(lastGemini), error: null });
    const combined = native ? report : withGemini(await readGemini());
    set({ report: combined, error: null, busy: false });
    askAtReset(combined);
  } catch (e) {
    set({ error: String(e), busy: false });
  }
}

let atReset: ReturnType<typeof setTimeout> | null = null;

/** Ask again once the soonest reset in `report` has passed. */
function askAtReset(report: LimitsReport) {
  if (atReset) clearTimeout(atReset);
  const at = nextReset(report, Date.now());
  atReset = at === null ? null : setTimeout(() => void refreshLimits(), at - Date.now() + AFTER_RESET_MS);
}

export function useLimits(): Limits {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
}

/** Mount once (the status bar): asks on start, on focus, and every 15
 *  minutes while the window shows. */
export function useLimitsPolling() {
  useEffect(() => {
    void refreshLimits();
    const focus = () => void refreshLimits();
    const t = setInterval(() => {
      if (!document.hidden && Date.now() - lastAsked >= EVERY_MS) void refreshLimits();
    }, 60_000);
    window.addEventListener("focus", focus);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", focus);
    };
  }, []);
}
