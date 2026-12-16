// Updates: the app checks GitHub's latest release (tauri.conf.json,
// plugins.updater) soon after launch and every few hours, downloads a newer
// version in the background, and installs it over this one. Then, unless
// Settings says to ask first, it relaunches into it by itself at a quiet
// moment (S115: quietUpdate.ts decides when), after saving a checkpoint so it
// opens where you were, and says what's new. Agents run in the daemon, so a
// relaunch costs only a second. Restart now, in the sidebar or Settings,
// does the same at once.
import { useEffect, useSyncExternalStore } from "react";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";
import { flushMetrics, track } from "./metricsDesktop";
import { isPreview } from "./client";
import { flash, flashSetting, getState, openSettings } from "./store";
import { IS_WEB } from "../web/platform";
import { installMode, landed, mayRelaunch, relaunchTarget, updatedTo, type Installed, type Tries } from "./quietUpdate";
import { captureCheckpoint, dropCheckpoint, restoreCheckpoint, saveCheckpoint, takeCheckpoint } from "./checkpoint";
import { quietNow, watchQuietMoment } from "./quietUpdateRunner";

/** Observatory Dev (scripts/dev-app.sh): rebuilt from main after each merge,
 *  so it never installs a release over itself. */
export const DEV_APP = import.meta.env.VITE_OBSERVATORY_CHANNEL === "dev";

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "current" }
  | { kind: "downloading"; version: string; notes: string[]; percent: number | null }
  | { kind: "ready"; version: string; notes: string[] }
  | { kind: "error"; message: string };

const FIRST_CHECK_MS = 15_000;
const CHECK_EVERY_MS = 6 * 60 * 60_000;
/** The version installed and its notes, until a launch shows it running:
 *  quitting by hand gets the toast too (quietUpdate.ts updatedTo). */
const INSTALLED_KEY = "observatory.update.installed";
/** The version a relaunch is for, written just before it: {target, at}. */
const TARGET_KEY = "observatory.update.relaunch";
/** One automatic relaunch per version, and none for one that didn't take. */
const TRIES_KEY = "observatory.update.tries";

function tries(): Tries {
  try {
    const t = JSON.parse(localStorage.getItem(TRIES_KEY) ?? "null");
    return { tried: typeof t?.tried === "string" ? t.tried : null, failed: typeof t?.failed === "string" ? t.failed : null };
  } catch {
    return { tried: null, failed: null };
  }
}

function keepTries(patch: Partial<Tries>) {
  try {
    localStorage.setItem(TRIES_KEY, JSON.stringify({ ...tries(), ...patch }));
  } catch {
    // Without storage the checkpoint still says where a relaunch landed.
  }
}

let state: UpdateState = { kind: "idle" };
/** The update this launch started on, for Settings' What's new. */
let applied: Installed | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

function set(next: UpdateState) {
  state = next;
  if (next.kind === "ready") {
    try {
      localStorage.setItem(INSTALLED_KEY, JSON.stringify({ version: next.version, notes: next.notes }));
    } catch {
      // The toast after a quit is a nicety; a relaunch's checkpoint has it too.
    }
  }
  listeners.forEach((l) => l());
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(subscribe, () => state);
}

/** The version this launch updated to, and what's new in it; null on any
 *  other launch. */
export function useUpdated(): Installed | null {
  return useSyncExternalStore(subscribe, () => applied);
}

/** Look for a newer release and, if there is one, download and install it.
 *  `manual` is a click on "Check for updates": it says what it found. */
export async function checkForUpdates(manual = false): Promise<void> {
  if (isPreview()) {
    if (manual) flash("Updates are checked in the app, not the browser preview.");
    return;
  }
  if (DEV_APP) {
    if (manual) flash("Observatory Dev rebuilds itself from main after each merge, not from releases.");
    return;
  }
  // Once one is installed, or while one is on its way, there's nothing to do.
  if (state.kind === "ready" || state.kind === "downloading" || state.kind === "checking") return;
  set({ kind: "checking" });
  try {
    const update = await check();
    if (!update) {
      set({ kind: "current" });
      if (manual) flash("Observatory is up to date.");
      return;
    }
    const version = update.version;
    const notes = noteLines(update.body);
    let total = 0;
    let got = 0;
    set({ kind: "downloading", version, notes, percent: null });
    await update.downloadAndInstall((e) => {
      if (e.event === "Started") total = e.data.contentLength ?? 0;
      else if (e.event === "Progress") {
        got += e.data.chunkLength;
        if (total) set({ kind: "downloading", version, notes, percent: Math.min(100, Math.round((got / total) * 100)) });
      }
    });
    set({ kind: "ready", version, notes });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    set({ kind: "error", message });
    // A background check failing (offline, GitHub down) isn't worth a word;
    // the next one will try again.
    if (manual) flash(`Couldn't check for updates: ${message}`);
  }
}

/** A release's notes as their bullet points: the release script writes one
 *  "- " line per change. Anything else (a release written by hand) is kept
 *  a line at a time; a version-only placeholder says nothing and is dropped. */
export function noteLines(body: string | undefined): string[] {
  return (body ?? "")
    .split("\n")
    .map((l) => l.replace(/^\s*[-*]\s+/, "").trim())
    .filter((l) => l && !/^Observatory \d+\.\d+/.test(l));
}

/** Relaunch into the installed update, saving a checkpoint first so it opens
 *  where you were. `quiet` is the automatic one (quietUpdateRunner.ts): it
 *  relaunches only once the checkpoint is saved, and only if the moment is
 *  still quiet after. False when it failed. */
export async function restartToUpdate(quiet = false): Promise<boolean> {
  const ready = state.kind === "ready" ? state : null;
  const saved = !!ready && (await saveCheckpoint(captureCheckpoint(ready.version, ready.notes)));
  if (quiet && !saved) return false;
  if (quiet && !(await quietNow())) {
    await dropCheckpoint();
    return true;
  }
  try {
    if (ready) {
      try {
        localStorage.setItem(TARGET_KEY, JSON.stringify({ target: ready.version, at: Date.now() }));
      } catch {
        // The checkpoint names the version too.
      }
      if (quiet) keepTries({ tried: ready.version });
    }
    track("action", quiet ? "update.apply.quiet" : "update.apply");
    await flushMetrics();
    if (isPreview()) {
      // The demo's relaunch: the page again, without ?update=ready.
      location.replace(location.pathname);
      return true;
    }
    await relaunch();
    return true;
  } catch (e) {
    if (saved) await dropCheckpoint();
    if (!quiet) flash(`Couldn't restart: ${e instanceof Error ? e.message : String(e)}. Quit and reopen Observatory to finish updating.`);
    return false;
  }
}

/** At launch: put back the checkpoint a relaunch saved, and say which
 *  version this is now when an update brought it. */
async function afterLaunch() {
  // Read before anything waits: an update found this run writes it anew.
  let raw: string | null = null;
  let aimed: string | null = null;
  try {
    raw = localStorage.getItem(INSTALLED_KEY);
    aimed = relaunchTarget(localStorage.getItem(TARGET_KEY), Date.now());
    localStorage.removeItem(INSTALLED_KEY);
    localStorage.removeItem(TARGET_KEY);
  } catch {
    // Without storage, only a relaunch's checkpoint says.
  }
  const cp = await takeCheckpoint();
  if (cp) void restoreCheckpoint(cp);
  const current = isPreview() ? null : await getVersion().catch(() => null);
  // Back on the old version: the update didn't take. Say so, and don't try
  // it by itself again (one that comes back the same would loop).
  const target = aimed ?? cp?.version ?? null;
  if (landed(target, current) === "failed") {
    keepTries({ failed: target });
    flashSetting(`Couldn't finish updating to ${target}. Restart now in Settings › Updates tries again.`, { tab: "Updates", row: "updates" });
    return;
  }
  const done = updatedTo(raw, current) ?? (cp && (current === null || cp.version === current) ? { version: cp.version, notes: cp.notes } : null);
  if (!done) return;
  applied = done;
  listeners.forEach((l) => l());
  const whatsNew = { label: "What's new", run: () => openSettings({ tab: "Updates", row: "updates" }) };
  flash(done.notes.length ? `Updated to ${done.version} ·` : `Updated to ${done.version}`, 10_000, done.notes.length ? whatsNew : null);
}

/** Mount once: checks shortly after launch, then every few hours, and
 *  applies an installed update at a quiet moment. Not in the web build: the
 *  hub updates by rebuilding. */
export function useUpdateCheck() {
  useEffect(() => {
    if (IS_WEB) return;
    void afterLaunch();
    const quietly = () =>
      watchQuietMoment(
        () => state.kind === "ready" && installMode(getState().prefs) === "quiet" && mayRelaunch(state.version, tries()),
        () => restartToUpdate(true),
      );
    // `?update=ready` in the browser preview: an update waiting to restart,
    // which applies itself at a quiet moment as the app's would.
    if (isPreview() && new URLSearchParams(location.search).get("update") === "ready") {
      set({
        kind: "ready",
        version: "0.5.2",
        notes: noteLines("- Comment on a mockup, and the agent fixes it\n- A shelf of the files each task has shown\n- Release notes when an update is ready"),
      });
      return quietly();
    }
    if (isPreview() || import.meta.env.DEV || DEV_APP) return;
    const stopQuiet = quietly();
    const first = setTimeout(() => void checkForUpdates(), FIRST_CHECK_MS);
    const every = setInterval(() => void checkForUpdates(), CHECK_EVERY_MS);
    return () => {
      stopQuiet();
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);
}
