// Tells each machine whose leads this app has cards for what its serve goes by
// when it acts for them (leadHand.ts): the cards, your budgets and caps, when
// a level last changed, and words of yours still waiting here for a lead's
// turn to end. Told at once when any of it changes. And its switch, for
// Settings › Machines.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cardsWithBudgets } from "./budgetHold";
import { spentElsewhere, tellSpent, type SpentRow } from "./budgetSpend";
import { allCards, subscribe as onCards } from "./cards";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { wordsQueued } from "./leadActRunner";
import { leadActs } from "./leadActions";
import { HAND_PREFS, noteLeads, stamp, times, untimed, type Hand, type HandNote, type Stamps } from "./leadHand";
import { placesOn } from "./leadTasks";
import { flash, getState, listedProject, subscribe, type State } from "./store";
import type { DesktopPrefs } from "./theme";
import { placeOf } from "./usageData";

const EVERY_MS = 10_000;
/** Told again though nothing changed: a machine that lost its file has it back. */
const AGAIN_MS = 5 * 60_000;
const READ_MS = 30_000;
const HERE = "";

/** Those whose projects are known, and of them those that are there now. */
const seen = (s: State) => [...(s.loaded ? [HERE] : []), ...Object.keys(s.hubs).filter((m) => s.hubs[m].loaded)];
const machines = (s: State) => seen(s).filter((m) => m === HERE || s.hubs[m].state === "connected");

/** What was told of each machine's leads last, and when each changed: kept, so
 *  a change made while it was out of reach has its own time. */
type Known = Record<string, { leads: Parameters<typeof noteLeads>[1]; prefs?: Stamps; checks?: true }>;
const KEY = "observatory.leadHandNote";
function known(): Known {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}
function clientId(): string {
  const id = localStorage.getItem(`${KEY}.client`) ?? crypto.randomUUID();
  localStorage.setItem(`${KEY}.client`, id);
  return id;
}

/** What the other machines spent, for `machine`'s server to count too. A
 *  project it has a clone of is told as that clone. */
function spentFor(s: State, machine: string): SpentRow[] | undefined {
  return tellSpent(s, allCards(), performance.now(), (report) => {
    const its = new Map(Object.values(s.projects).flatMap((p) => ((s.machineOf[p.id] ?? HERE) === machine ? [[listedProject(s, p.id), p.repo_path]] : [])));
    const at = placeOf(s);
    return spentElsewhere(report, machine || null, (b) => {
      const p = at(b);
      return p ? (its.get(listedProject(s, p.id)) ?? p.name) : b.cwd;
    });
  });
}

function noteFor(s: State, machine: string, prefs: DesktopPrefs, now: number): Omit<HandNote, "client" | "at"> {
  const all = known();
  const was = all[machine] ?? { leads: {} };
  const cards = Object.fromEntries(Object.entries(cardsWithBudgets(s, allCards())).filter(([id]) => s.projects[id] && (s.machineOf[id] ?? HERE) === machine));
  const { leads, known: next } = noteLeads(cards, was.leads, now, leadActs().levels, !all[machine]);
  // The check before done and its reviewer are said either way: off, or the usual reviewer, isn't "ask the machine's own file".
  const mine = { ...Object.fromEntries(HAND_PREFS.flatMap((k) => (prefs[k] === undefined ? [] : [[k, prefs[k]]]))), reviewOn: prefs.reviewOn === true, reviewCommand: prefs.reviewCommand ?? "", workspaces: placesOn(prefs, machine || null) } as Partial<DesktopPrefs>;
  // An app from before the check's prefs were told has no times for them.
  const before = was.prefs && !was.checks ? untimed(was.prefs, mine, ["reviewOn", "reviewCommand", "careLevels"]) : was.prefs;
  const kept = stamp(mine, before, now);
  localStorage.setItem(KEY, JSON.stringify({ ...all, [machine]: { leads: next, prefs: kept, checks: true } }));
  const ids = leads.flatMap((l) => (l.card?.lead ? [l.card.lead.agentId] : []));
  const { levelAt } = leadActs();
  return {
    leads,
    prefs: mine,
    prefsAt: times(kept),
    words: ids.filter(wordsQueued),
    spent: spentFor(s, machine),
    levelAt: Object.fromEntries(ids.flatMap((id) => (levelAt[id] ? [[id, levelAt[id]]] : []))),
  };
}

const told = new Map<string, { key: string; at: number }>();
let last: Promise<unknown> = Promise.resolve();

/** Tell every machine that's there what changed; those that couldn't be told. */
export function tellHands(): Promise<string[]> {
  const next = last.then(tell, tell);
  last = next;
  return next;
}
async function tell(): Promise<string[]> {
  if (isPreview() || !getState().loaded) return [];
  // From the file: the app's own copy is empty until it's read.
  const prefs = await invoke<DesktopPrefs>("read_desktop_prefs").catch(() => null);
  const s = getState();
  if (!prefs || (!Object.keys(prefs).length && Object.keys(s.prefs).length)) return [];
  const failed: string[] = [];
  // A change made while a machine is out of reach keeps the time it was made.
  for (const m of seen(s)) if (!machines(s).includes(m)) noteFor(s, m, prefs, Date.now());
  await Promise.all(
    machines(s).map(async (m) => {
      const now = Date.now();
      const note = noteFor(s, m, prefs, now);
      const key = JSON.stringify(note);
      const was = told.get(m);
      if (was?.key === key && now - was.at < AGAIN_MS) return;
      if (!was && !note.leads.length) return;
      try {
        await invokeOn(m || null, "lead_hand_note", { note: { client: clientId(), ...note } });
        told.set(m, { key, at: now });
      } catch {
        // Out of reach, or from before serves acted: told at a later look.
        failed.push(m);
      }
    }),
  );
  return failed;
}

/** After a lead's level changes: its machine goes by the old one until told. */
export async function tellLevel(projectId: string) {
  const machine = getState().machineOf[projectId] ?? HERE;
  const failed = await tellHands();
  const there = machines(getState()).includes(machine);
  const h = hands[machine];
  if (h?.on && (!there || failed.includes(machine))) flash(`${machine || "This machine"} hasn't heard of the new level: until it does, it goes by the old one`, 8000);
}

// ---- its switch ----

let hands: Record<string, Hand> = {};
const subs = new Set<() => void>();
function set(machine: string, h: Hand) {
  if (JSON.stringify(hands[machine]) === JSON.stringify(h)) return;
  hands = { ...hands, [machine]: h };
  subs.forEach((f) => f());
}
/** Each machine's serve, by the machine's name ("" for this one). */
export const useHands = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => hands);

/** The preview's: a server on each of its other machines, none here. */
function madeUp(s: State, machine: string): Hand {
  const leads = Object.values(s.agents).flatMap((a) => (/^Lead /.test(a.name) && (s.machineOf[a.id] ?? HERE) === machine ? [a.id] : []));
  const now = Date.now();
  return machine
    ? { name: machine, on: true, running: true, leads, since: now - 3_600_000, seen: now, why: null }
    : { name: "This Mac", on: true, running: false, leads: [], since: null, seen: null, why: "its server isn't running" };
}

export async function readHands(): Promise<void> {
  if (isPreview()) return machines(getState()).forEach((m) => set(m, hands[m] ?? madeUp(getState(), m)));
  await Promise.all(machines(getState()).map((m) => invokeOn<Hand>(m || null, "lead_hand_state").then((h) => set(m, h), () => {})));
}
export async function setHandOn(machine: string, on: boolean): Promise<void> {
  if (isPreview()) return set(machine, { ...madeUp(getState(), machine), on });
  try {
    set(machine, await invokeOn<Hand>(machine || null, "lead_hand_set", { on }));
  } catch (e) {
    flash(`Couldn't change it: ${e instanceof Error ? e.message : String(e)}`, 6000);
  }
}

/** Mount once. */
export function useHandNotes() {
  useEffect(() => {
    if (isPreview()) return;
    const say = () => void tellHands();
    let { queue } = getState();
    const offs = [
      onCards(say),
      subscribe(() => {
        if (getState().queue === queue) return;
        queue = getState().queue;
        say();
      }),
    ];
    const timers = [setInterval(say, EVERY_MS), setInterval(() => void readHands(), READ_MS)];
    say();
    void readHands();
    return () => {
      offs.forEach((f) => f());
      timers.forEach(clearInterval);
    };
  }, []);
}
