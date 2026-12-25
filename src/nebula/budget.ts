// Budgets: spend you'd like to stay under, today and over the last seven
// days, in the same API-equivalent dollars the usage view shows. Crossing
// 80% and 100% gets one nudge each (a banner and a flash); the sidebar's
// usage chip turns amber, then red. Also what each task and branch has
// cost, for the rows that show it. Over a budget, Dispatch holds its
// pending tasks (budgetHold.ts).
import { useEffect, useMemo } from "react";
import { budgets, costBySession, holds, type Holds } from "./budgetHold";
import { allCards, subscribe as onCards, useCards } from "./cards";
import { budgeted, countedToo } from "./budgetSpend";
import { flash, getState, setState, subscribe, useAppState, type State } from "./store";
import { savePrefs } from "./theme";
import { machinesTogether } from "./budgetWords";
import { notify } from "./notify";
import { money } from "./usage";

export { budgets, budgetLevel, costBySession } from "./budgetHold";
export type { BudgetState } from "./budgetHold";

/** What's holding Dispatch's pending tasks, recomputed when spend, the
 *  budgets or the cards change (and each minute, so a new day lifts it). */
export function useHolds(): Holds {
  const s = useAppState();
  const cards = useCards();
  return useMemo(
    () => holds(s, cards),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.usage, s.usageElsewhere, s.hubs, s.prefs, s.projects, cards, s.minute],
  );
}

/** Where spend stands against your budgets, worked out again only when
 *  something it goes by moves. */
export function useBudgets(state: State) {
  return useMemo(
    () => budgets(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.usage, state.usageElsewhere, state.hubs, state.prefs, state.minute],
  );
}

/** Once, for a budget set before it counted the other machines: that it does
 *  now. Saved with the prefs, so another copy of the app doesn't say it again.
 *  With no budget there's nothing to tell, now or later. */
let telling = false;
function tellMachines() {
  const s = getState();
  const counted = countedToo(s);
  if (telling || !s.loaded || s.prefs.budgetsCountMachines) return;
  const has = budgeted(s.prefs, allCards());
  if (has ? !counted.length : !Object.keys(s.hubs).length || !Object.keys(s.prefs).length) return;
  telling = true;
  void savePrefs({ ...s.prefs, budgetsCountMachines: true });
  // Usage shows your own budgets; a project's is on its card.
  const yours = (s.prefs.dailyBudget ?? 0) > 0 || (s.prefs.weeklyBudget ?? 0) > 0;
  if (has) flash(machinesTogether(counted), 20_000, yours ? { label: "See budgets", run: () => setState({ view: "usage" }) } : undefined);
}

const ALERTS_KEY = "observatory.budget-alerts";

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Which nudges already went out today, so each fires once a day. */
function sent(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(ALERTS_KEY) ?? "{}");
    return new Set(raw.day === today() ? raw.keys : []);
  } catch {
    return new Set();
  }
}

function remember(keys: Set<string>) {
  try {
    localStorage.setItem(ALERTS_KEY, JSON.stringify({ day: today(), keys: [...keys] }));
  } catch {
    // Without storage a nudge may repeat after a relaunch.
  }
}

/** Mount once: nudges when spend crosses 80% or 100% of a budget. */
export function useBudgetWatch() {
  useEffect(() => {
    let usage = getState().usage;
    let prefs = getState().prefs;
    let elsewhere = getState().usageElsewhere;
    tellMachines();
    const offs = [onCards(tellMachines), subscribe(() => {
      tellMachines();
      const s = getState();
      if (s.usage === usage && s.usageElsewhere === elsewhere && s.prefs === prefs) return;
      elsewhere = s.usageElsewhere;
      usage = s.usage;
      prefs = s.prefs;
      const done = sent();
      let changed = false;
      for (const b of budgets(s)) {
        const level = b.share >= 1 ? 100 : b.share >= 0.8 ? 80 : 0;
        // The amount is part of it: raising a budget you went over re-arms
        // its nudges.
        const key = `${b.kind}:${b.budget}:${level}`;
        if (!level || done.has(key)) continue;
        done.add(key);
        changed = true;
        const title = level === 100 ? `Over your ${b.kind} budget` : `${Math.round(b.share * 100)}% of your ${b.kind} budget`;
        const body = `${money(b.spent)} of ${money(b.budget)} spent ${b.label}.`;
        flash(`${title}: ${body}`);
        void notify(title, body);
      }
      if (changed) remember(done);
    })];
    return () => offs.forEach((f) => f());
  }, []);
}

/** The session cost map, recomputed only when a new usage scan lands. */
export function useSessionCosts(): Map<string, number> {
  const usage = useAppState().usage;
  return useMemo(() => costBySession(usage), [usage]);
}
