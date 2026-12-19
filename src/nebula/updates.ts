// Updates: the app checks GitHub's latest release (tauri.conf.json,
// plugins.updater) soon after launch and every few hours. When there's a
// newer one it asks first (Update, in the sidebar, the status bar or
// Settings), then downloads it with its progress showing, installs it, and
// restarts into it after saving a checkpoint, so it opens where you were and
// says what's new. Agents run in the daemon, so the restart costs a second.
import { useEffect, useSyncExternalStore } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";
import { flushMetrics, track } from "./metricsDesktop";
import { isPreview } from "./client";
import { flash, flashSetting, openSettings } from "./store";
import { IS_WEB } from "../web/platform";
import { landed, relaunchTarget, updatedTo, type Installed } from "./updateRelaunch";
import { captureCheckpoint, dropCheckpoint, restoreCheckpoint, saveCheckpoint, takeCheckpoint } from "./checkpoint";

/** Observatory Dev (scripts/dev-app.sh): rebuilt from main after each merge,
 *  so it never installs a release over itself. */
export const DEV_APP = import.meta.env.VITE_OBSERVATORY_CHANNEL === "dev";

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "current" }
  /** Found, and waiting for you to say Update. */
  | { kind: "available"; version: string; notes: string[] }
  | { kind: "downloading"; version: string; notes: string[]; percent: number | null }
  /** Downloaded and installed; saving the checkpoint and restarting. */
  | { kind: "preparing"; version: string; notes: string[] }
  /** Installed, and the restart didn't happen: Restart to update. */
  | { kind: "ready"; version: string; notes: string[] }
  | { kind: "error"; message: string };

const FIRST_CHECK_MS = 15_000;
const CHECK_EVERY_MS = 6 * 60 * 60_000;
/** The version installed and its notes, until a launch shows it running:
 *  quitting by hand gets the toast too (updateRelaunch.ts updatedTo). */
const INSTALLED_KEY = "observatory.update.installed";
/** The version a relaunch is for, written just before it: {target, at}. */
const TARGET_KEY = "observatory.update.relaunch";
/** The version you closed the Update card on: it stays in Settings, and
 *  the next one asks again. */
const DISMISSED_KEY = "observatory.update.dismissed";

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

let state: UpdateState = { kind: "idle" };
/** The update this launch started on, for Settings' What's new. */
let applied: Installed | null = null;
/** The release check() found, kept for Update to download. */
let found: Update | null = null;
let dismissed: string | null = readDismissed();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

function set(next: UpdateState) {
  state = next;
  listeners.forEach((l) => l());
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(subscribe, () => state);
}

/** An update found and waiting, unless you closed its card: what the
 *  sidebar and status bar offer. Downloading on shows whatever was closed. */
export function useUpdateOffer(): UpdateState {
  const s = useSyncExternalStore(subscribe, () => state);
  const d = useSyncExternalStore(subscribe, () => dismissed);
  return s.kind === "available" && s.version === d ? { kind: "idle" } : s;
}

/** Close the Update card for this version; Settings still offers it. */
export function dismissUpdate(version: string) {
  dismissed = version;
  try {
    localStorage.setItem(DISMISSED_KEY, version);
  } catch {
    // Closed for this launch only.
  }
  listeners.forEach((l) => l());
}

/** The version this launch updated to, and what's new in it; null on any
 *  other launch. */
export function useUpdated(): Installed | null {
  return useSyncExternalStore(subscribe, () => applied);
}

/** Look for a newer release and, if there is one, offer it: nothing
 *  downloads until you say Update. `manual` is a click on "Check for
 *  updates": it says what it found. */
export async function checkForUpdates(manual = false): Promise<void> {
  if (isPreview()) {
    if (manual) flash("Updates are checked in the app, not the browser preview.");
    return;
  }
  if (DEV_APP) {
    if (manual) flash("Observatory Dev rebuilds itself from main after each merge, not from releases.");
    return;
  }
  // While one is on its way, or installed, there's nothing to do.
  if (state.kind === "checking" || state.kind === "downloading" || state.kind === "preparing" || state.kind === "ready") return;
  set({ kind: "checking" });
  try {
    const update = await check();
    if (!update) {
      found = null;
      set({ kind: "current" });
      if (manual) flash("Observatory is up to date.");
      return;
    }
    found = update;
    set({ kind: "available", version: update.version, notes: noteLines(update.body) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    set({ kind: "error", message });
    // A background check failing (offline, GitHub down) isn't worth a word;
    // the next one will try again.
    if (manual) flash(`Couldn't check for updates: ${message}`);
  }
}

/** Update: download the offered release with its progress showing, install
 *  it, then restart into it. A failed download goes back to the offer. */
export async function downloadUpdate(): Promise<void> {
  if (state.kind !== "available") return;
  const { version, notes } = state;
  track("action", "update.download");
  set({ kind: "downloading", version, notes, percent: isPreview() ? 0 : null });
  if (isPreview()) {
    // The demo's download: a few seconds of progress, then the restart.
    for (let p = 10; p <= 100; p += 10) {
      await new Promise((r) => setTimeout(r, 250));
      set({ kind: "downloading", version, notes, percent: p });
    }
  } else {
    try {
      if (!found) throw new Error("the update is no longer there; check again");
      let total = 0;
      let got = 0;
      await found.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        else if (e.event === "Progress") {
          got += e.data.chunkLength;
          if (total) set({ kind: "downloading", version, notes, percent: Math.min(100, Math.round((got / total) * 100)) });
        }
      });
    } catch (e) {
      set({ kind: "available", version, notes });
      flashSetting(`Couldn't download ${version}: ${e instanceof Error ? e.message : String(e)}`, { tab: "Updates", row: "updates" });
      return;
    }
  }
  set({ kind: "preparing", version, notes });
  try {
    localStorage.setItem(INSTALLED_KEY, JSON.stringify({ version, notes }));
  } catch {
    // The toast after a quit is a nicety; the restart's checkpoint has it too.
  }
  if (!(await restartToUpdate())) set({ kind: "ready", version, notes });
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

/** Restart into the installed update, saving a checkpoint first so it opens
 *  where you were. False when it didn't restart. */
export async function restartToUpdate(): Promise<boolean> {
  const ready = state.kind === "preparing" || state.kind === "ready" ? state : null;
  const saved = !!ready && (await saveCheckpoint(captureCheckpoint(ready.version, ready.notes)));
  try {
    if (ready) {
      try {
        localStorage.setItem(TARGET_KEY, JSON.stringify({ target: ready.version, at: Date.now() }));
      } catch {
        // The checkpoint names the version too.
      }
    }
    track("action", "update.apply");
    await flushMetrics();
    if (isPreview()) {
      // The demo's relaunch: the page again, without ?update=available.
      location.replace(location.pathname);
      return true;
    }
    await relaunch();
    return true;
  } catch (e) {
    if (saved) await dropCheckpoint();
    flash(`Couldn't restart: ${e instanceof Error ? e.message : String(e)}. Quit and reopen Observatory to finish updating.`);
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
  // Back on the old version: the update didn't take. Say so; the next check
  // offers it again.
  const target = aimed ?? cp?.version ?? null;
  if (landed(target, current) === "failed") {
    flashSetting(`Couldn't finish updating to ${target}. Check for updates in Settings › Updates to try again.`, { tab: "Updates", row: "updates" });
    return;
  }
  const done = updatedTo(raw, current) ?? (cp && (current === null || cp.version === current) ? { version: cp.version, notes: cp.notes } : null);
  if (!done) return;
  applied = done;
  listeners.forEach((l) => l());
  const whatsNew = { label: "What's new", run: () => openSettings({ tab: "Updates", row: "updates" }) };
  flash(done.notes.length ? `Updated to ${done.version} ·` : `Updated to ${done.version}`, 10_000, done.notes.length ? whatsNew : null);
}

/** Mount once: checks shortly after launch, then every few hours. Not in
 *  the web build: the hub updates by rebuilding. */
export function useUpdateCheck() {
  useEffect(() => {
    if (IS_WEB) return;
    void afterLaunch();
    // `?update=available` in the browser preview: an update on offer, whose
    // Update runs a pretend download and restarts the page.
    if (isPreview() && new URLSearchParams(location.search).get("update") === "available") {
      set({
        kind: "available",
        version: "0.5.2",
        notes: noteLines("- Comment on a mockup, and the agent fixes it\n- A shelf of the files each task has shown\n- Release notes when an update is ready"),
      });
      return;
    }
    if (isPreview() || import.meta.env.DEV || DEV_APP) return;
    const first = setTimeout(() => void checkForUpdates(), FIRST_CHECK_MS);
    const every = setInterval(() => void checkForUpdates(), CHECK_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);
}
