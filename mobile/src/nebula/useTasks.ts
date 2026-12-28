// The Tasks tab's data (S96): every reached machine's threads by where they
// stand (taskStates.ts, shared), with Decisions' list (so Ready for you's
// "to decide" is the very list Decisions shows), the threads at a usage
// limit (S85's records) and the leads left out; each machine's best-scored
// ideas; and the working threads' live lines, read off their terminals a
// few at a time while the tab is on screen.
import type { OfItem } from "@shared/nebula/hostItems";
import { useIsFocused } from "expo-router";
import { useFoldTasks, useItemPrs } from "./items";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { tasksAcross, upNext, type ByState, type NextIdea, type Task } from "@shared/nebula/taskStates";
import { localDay } from "@shared/nebula/ideaList";
import { useMachines } from "./fleet";
import { useDecisions, type Decision } from "./decisions";
import { stopsIn, useStops } from "./threadState";
import { leadKeys, useLeadsAcross } from "./useLeads";
import { readScreen } from "./screen";
import { readLive, type LiveLine } from "./liveLine";
import { same } from "@/lib/same";
import { hasIdeas, ideaMachinesOf, NO_TASKS, settleTasks, type TaskLists } from "./taskView";

export interface Tasks {
  all: Task[];
  by: ByState;
  next: NextIdea[];
  /** Some machine's desktop keeps ideas: Up next has something to say. */
  ideas: boolean;
  /** Decisions' list, by threadKey: what each waits on. */
  decisions: ReadonlyMap<string, Decision>;
  /** A machine's world is in. */
  loaded: boolean;
}

export function useTasks(now: number): Tasks {
  const focused = useIsFocused();
  const machines = useMachines();
  const { list } = useDecisions();
  const stops = useStops();
  const { limited, waits } = useMemo(() => stopsIn(stops), [stops]);
  const leads = useLeadsAcross();
  const hide = useMemo(() => leadKeys(leads), [leads]);
  const loaded = useMemo(() => machines.filter((m) => m.world.loaded), [machines]);
  const each = useMemo(() => tasksAcross({ machines: loaded, decisions: list.map((d) => d.key), limited, waits, hide, now }), [loaded, list, limited, waits, hide, now]);
  // One per piece of work (S161): a review isn't a task of its own.
  const folded = useFoldTasks(each, loaded);
  useItemPrs(loaded, focused);
  // A task that says what it said is the one it was, so a list of them is
  // drawn again only when one changes.
  const kept = useRef<TaskLists>(NO_TASKS);
  const { all, by } = useMemo(() => (kept.current = settleTasks(kept.current, folded)), [folded]);
  const ideaMs = useMemo(() => ideaMachinesOf(loaded), [loaded]);
  const day = localDay(new Date(now));
  const next = useMemo(() => upNext(ideaMs, day), [ideaMs, day]);
  const decisions = useMemo(() => new Map(list.map((d) => [d.key, d])), [list]);
  const ideas = hasIdeas(ideaMs);
  const known = loaded.length > 0;
  return useMemo(() => ({ all, by, next, ideas, decisions, loaded: known }), [all, by, next, ideas, decisions, known]);
}

/** Working threads whose live line is read at once: each read is up to
 *  48 KB of screen and a parse, so only the first few listed. */
export const LIVE_MAX = 4;
/** How often each is read again while the tab is on screen. */
const LIVE_EVERY_MS = 6_000;

/** The live line of the first few working threads, by threadKey, read one
 *  at a time while `on` (the tab on screen, the app in front). */
export function useLiveLines(working: readonly (Task & { item?: OfItem })[], on: boolean): Record<string, LiveLine> {
  const [lines, setLines] = useState<Record<string, LiveLine>>({});
  const rows = useRef(working);
  rows.current = working;
  useEffect(() => {
    if (!on) return;
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    const pass = async () => {
      const now = rows.current.map((r) => ({ ...r, agent: r.item?.shown ?? r.agent })).filter((r) => r.agent.status === "running" && r.agent.alive).slice(0, LIVE_MAX);
      for (const r of now) {
        if (!live) return;
        if (AppState.currentState !== "active") break;
        const screen = await readScreen(r.hostId, r.agent).catch(() => null);
        if (!live) return;
        if (screen) {
          const l = readLive(screen);
          setLines((m) => (same(m[r.key], l) ? m : { ...m, [r.key]: l }));
        }
      }
      if (live) t = setTimeout(pass, LIVE_EVERY_MS);
    };
    void pass();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [on]);
  return lines;
}
