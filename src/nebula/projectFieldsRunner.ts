// Keeps this Mac's project cards and nebula's settings in step (S95,
// projectFields.ts), so the phone reads and changes a project's settings
// through the serve: at start, when the window comes to the front (the
// phone may have changed one meanwhile), and soon after a card changes
// here. This Mac's projects only: another machine's file is its own, and
// only its projects' permissions are read (machineLevelRunner.ts). What
// the desktop last left in the file is kept per repo in localStorage, to
// tell its own changes from the phone's.
import { useEffect } from "react";
import { isPreview, readCardSources } from "./client";
import { cardFor, draftCard, patchCard, useCards } from "./cards";
import { readLevels } from "./machineLevelRunner";
import { entryIn, reconcile, type Entry } from "./projectFields";
import { loadSettings, writeProjectSetting } from "./settings";
import { getState, useAppState } from "./store";

const SEEN = "observatory.projectFieldsSeen";

function readSeen(): Record<string, Entry> {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function writeSeen(seen: Record<string, Entry>) {
  try {
    localStorage.setItem(SEEN, JSON.stringify(seen));
  } catch {
    // Without storage, the next pass takes the file's values as new.
  }
}

async function pass() {
  const s = getState();
  const settings = await loadSettings();
  const seen = readSeen();
  for (const p of Object.values(s.projects)) {
    if (s.machineOf[p.id]) continue;
    const saved = cardFor(p.id);
    const entry = entryIn(settings, p.repo_path);
    // No card and nothing in the file: nothing to keep in step yet.
    if (!saved && !Object.keys(entry).length) continue;
    const base = saved ?? draftCard(await readCardSources(p.repo_path).catch(() => ({ files: [], isGitRepo: true })));
    const r = reconcile(base, entry, seen[p.repo_path] ?? null);
    if (Object.keys(r.patch).length) patchCard(p.id, r.patch, base);
    try {
      for (const [field, v] of Object.entries(r.writes)) await writeProjectSetting(p.repo_path, field, v ?? "");
      seen[p.repo_path] = r.seen;
    } catch {
      // Tried again on the next pass; `seen` stays as it was.
    }
  }
  writeSeen(seen);
}

let running: Promise<void> | null = null;
let again = false;

/** One pass now, or another right after the one running. */
export function syncProjectFields(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await pass().catch(() => {});
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Mount once (the brain). */
export function useProjectFieldsSync() {
  const cards = useCards();
  const { projects, link, hubs, prefs } = useAppState();
  const ready = link.state === "connected" && Object.keys(projects).length > 0;
  useEffect(() => {
    if (isPreview() || !ready) return;
    const t = setTimeout(() => void syncProjectFields(), 500);
    return () => clearTimeout(t);
  }, [cards, projects, ready]);
  // Another machine's levels: once its projects are in, when it's back, when
  // a lead that decides there was restarted from here, and when the window
  // comes to the front (the phone may have changed one).
  const deciders = Object.keys(projects).map((id) => cards[id]?.leadDecides ?? "").join();
  const up = Object.keys(hubs).filter((m) => hubs[m].state === "connected").sort().join("\n");
  useEffect(() => {
    if (!up) return;
    const t = setTimeout(() => void readLevels(), 500);
    const onFocus = () => void readLevels();
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [up, projects, prefs.permissionsDefault, deciders]);
  useEffect(() => {
    if (isPreview()) return;
    const onFocus = () => getState().link.state === "connected" && void syncProjectFields();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
}
