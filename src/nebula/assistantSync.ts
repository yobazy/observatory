// What each connected machine says of the assistant, read now and then while
// the app runs (assistantMove.ts decides what it means): the phone may move
// it or turn it off while this Mac sleeps, and a machine that was away for a
// move is told when it's back. Settings › Assistant reads the same answers.
import { useEffect, useSyncExternalStore } from "react";
import { assistantWhere } from "./assistantHere";
import { movedTo, moveAssistant, stillOn, strays, tellOff, unfinished, type Home } from "./assistantMove";
import { homeWrite, readAssistantStatus, type AssistantStatus } from "./assistantStatus";
import { isPreview, request } from "./client";
import { invokeOn } from "./hubs";
import { machineList } from "./machines";
import { flash, getState, useAppState } from "./store";
import { savePrefs } from "./theme";

type Statuses = Readonly<Record<string, AssistantStatus | null>>;
interface Known {
  statuses: Statuses;
  /** Machines that may still run one, as they couldn't be told not to. */
  left: readonly string[];
  /** Its home, when a move off it failed and it couldn't be told to go on. */
  lost: string | null;
}

const LOST_KEY = "observatory.assistant.lost";
const LEFT_KEY = "observatory.assistant.leftOn";
const readLeft = (): string[] => {
  try {
    const x: unknown = JSON.parse(localStorage.getItem(LEFT_KEY) ?? "[]");
    return Array.isArray(x) ? x.filter((m) => typeof m === "string") : [];
  } catch {
    return [];
  }
};
const readLost = (): string | null => {
  try {
    return localStorage.getItem(LOST_KEY) || null;
  } catch {
    return null;
  }
};
let known: Known = { statuses: {}, left: readLeft(), lost: readLost() };
const listeners = new Set<() => void>();
function know(next: Partial<Known>) {
  known = { ...known, ...next };
  if (next.left)
    try {
      localStorage.setItem(LEFT_KEY, JSON.stringify(next.left));
    } catch {
      // Known while the app runs.
    }
  if (next.lost !== undefined)
    try {
      localStorage.setItem(LOST_KEY, next.lost ?? "");
    } catch {
      // Known while the app runs.
    }
  listeners.forEach((l) => l());
}
export const useAssistantKnown = (): Known =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => known,
  );

const machines = () => machineList(getState().prefs).map((p) => p.name);
const isUp = (m: string) => getState().hubs[m]?.state === "connected";
const hereName = () => getState().prefs.machineName?.trim() || "Mac";
/** What a home is called in the prefs. */
const named = (home: Home) => (home === "off" ? undefined : home === "here" ? hereName() : home.machine);
/** The prefs as they are now: another setting may have changed meanwhile. */
const save = (home: Home) => savePrefs({ ...getState().prefs, assistantOn: home === "here", assistantHome: named(home) });
const tell = (m: string, keeps: boolean, home: Home) => invokeOn(m, "write_desktop_prefs", homeWrite(keeps, named(home) ?? null) as unknown as Record<string, unknown>);

/** Its home as this Mac's prefs have it. */
export function homeNow(): Home {
  const { machine } = assistantWhere();
  return getState().prefs.assistantOn ? "here" : machine ? { machine } : "off";
}

let moving = false;
/** Moves so far: what a machine said before the last one isn't news. */
let moves = 0;

/** The move under way, kept so one the app quit during is finished. */
const MOVE_KEY = "observatory.assistant.move";
function keepMove(move: { from: Home; to: Home } | null) {
  try {
    if (move) localStorage.setItem(MOVE_KEY, JSON.stringify(move));
    else localStorage.removeItem(MOVE_KEY);
  } catch {
    // Known while the app runs.
  }
}
function cutShort(): { from: Home; to: Home } | null {
  try {
    return JSON.parse(localStorage.getItem(MOVE_KEY) ?? "null") as { from: Home; to: Home } | null;
  } catch {
    return null;
  }
}

/** Ask every machine, and follow what they say. */
export async function refreshAssistant() {
  const before = moves;
  const up = machines().filter(isUp);
  const got = await Promise.all(up.map(async (m) => [m, readAssistantStatus(await invokeOn(m, "assistant_status").catch(() => null))] as const));
  const current = () => !moving && moves === before;
  if (!current()) return;
  const statuses = Object.fromEntries(got);
  const { prefs } = getState();
  const home = prefs.assistantOn ? null : assistantWhere().machine;
  const at = homeNow();
  const cut = cutShort();
  if (cut) {
    const ends = [cut.from, cut.to].flatMap((h) => (typeof h === "object" ? [h.machine] : []));
    if (unfinished(cut, statuses)) {
      know({ statuses });
      return moveTo("off", cut.to, (h) => (h === "off" ? "off" : h === "here" ? "on this Mac" : `on ${h.machine}`));
    }
    if (ends.every((m) => statuses[m]) || prefs.assistantOn) keepMove(null);
  }
  if (known.lost) {
    const m = known.lost;
    const told = !!statuses[m] && (statuses[m].on || (await tell(m, true, { machine: m }).then(() => true, () => false)));
    if (!current()) return;
    if (told) statuses[m] = { ...statuses[m]!, on: true, home: m };
    return know({ statuses, lost: told || home !== m ? null : m });
  }
  const again = stillOn(known.left, home, statuses);
  const off = [...new Set([...again, ...strays(prefs.assistantOn ? "here" : home, statuses)])];
  if (!(await tellOff(off, (m) => tell(m, false, prefs.assistantOn ? "here" : home ? { machine: home } : "off"), current))) return;
  know({ statuses, left: known.left.filter((m) => !statuses[m] || again.includes(m)) });
  const to = movedTo(at, statuses, known.left);
  if (to) await save(to).catch(() => {});
}

/** Move it, and say how that went. */
export async function moveTo(from: Home, to: Home, label: (h: Home) => string) {
  if (moving) return;
  moving = true;
  moves++;
  keepMove({ from, to });
  try {
    const r = await moveAssistant(from, to, { machines: machines(), up: isUp, tell, save });
    know({ left: r.left, lost: r.lost });
    if (r.lost) flash(`Couldn't move it, and ${r.lost} dropped out before it heard to go on. It's told again once it's back.`, 8000);
    else if (r.unsaved) flash("Couldn't move it, or save that it stays here, so none may be running. Pick where it lives again.", 10_000);
    else if (!r.ok) flash(`Couldn't move it, so the assistant stays ${label(from)}.`, 6000);
    else if (!r.left.length) flash(to === "off" ? "The assistant is off" : `The assistant lives ${label(to)} now`);
  } finally {
    moving = false;
    keepMove(null);
  }
  await refreshAssistant();
}

/** Take back turning it off while `machine` was away: it never heard, or is
 *  told to go on once it's back. */
export async function keepOn(machine: string) {
  if (moving) return;
  const at = ++moves;
  try {
    await save({ machine });
    // What it last said of itself was from before.
    const { [machine]: _, ...statuses } = known.statuses;
    know({ statuses, left: known.left.filter((m) => m !== machine), lost: machine });
    flash(`The assistant stays on ${machine}`);
    // The others were told it's off.
    const others = machines().filter((m) => m !== machine && isUp(m));
    void tellOff(others, (m) => tell(m, false, { machine }), () => !moving && moves === at).then(refreshAssistant);
  } catch (e) {
    // Off again in memory too, as it is on disk.
    await save("off").catch(() => {});
    flash(`Couldn't save that, so it's still off: ${e instanceof Error ? e.message : String(e)}`, 6000);
  }
}

export const restartAssistant = (id: string, name = "the assistant") =>
  request("RestartAgent", { id }).then(
    () => flash(`Restarted ${name}`),
    (e: unknown) => flash(`Couldn't restart it: ${e instanceof Error ? e.message : String(e)}`, 6000),
  );

/** Mount once, in the main window; `every` seconds for as long. */
export function useAssistantWatch(every = 60) {
  const { hubs } = useAppState();
  const up = Object.keys(hubs)
    .filter((m) => hubs[m]?.state === "connected")
    .join("\n");
  useEffect(() => {
    if (!up || (isPreview() && every >= 60)) return;
    const look = () => void (document.hidden || refreshAssistant());
    look();
    const t = setInterval(look, every * 1000);
    window.addEventListener("focus", look);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", look);
    };
  }, [up, every]);
}
