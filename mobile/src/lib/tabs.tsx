// The five tabs, and when each is drawn. Each is kept once drawn; the ones
// not seen yet are drawn one at a time once the app has settled, so the first
// visit to one never opens on a blank page.
import { createContext, startTransition, use, useEffect, useState, type ComponentType } from "react";
import { useIsFocused } from "expo-router";
import { GateContext, makeGate } from "@/nebula/asleep";

export const TABS = [
  { name: "index", title: "Home" },
  { name: "tasks", title: "Tasks" },
  { name: "decisions", title: "Decisions" },
  { name: "projects", title: "Projects" },
  { name: "settings", title: "Settings" },
] as const;
export type TabId = (typeof TABS)[number]["name"];

/** Drawn as a transition, so a touch or an event goes ahead of it. Time for the first tab to be read and drawn, then between the others. */
const SETTLE_MS = 1_500;
const NEXT_MS = 600;

/** How many of the tabs may be drawn by now. */
export const ReadyTabs = createContext(0);

export function useReadyTabs(): number {
  const [ready, setReady] = useState(0);
  useEffect(() => {
    if (ready >= TABS.length) return;
    const t = setTimeout(() => startTransition(() => setReady(ready + 1)), ready ? NEXT_MS : SETTLE_MS);
    return () => clearTimeout(t);
  }, [ready]);
  return ready;
}

/** A tab's page, asleep while it isn't the one in front (asleep.ts). It's
 *  drawn once before that counts, so it opens on what there is. */
export function asTab(name: TabId, Page: ComponentType) {
  const at = TABS.findIndex((t) => t.name === name);
  return function Tab() {
    const focused = useIsFocused();
    const due = use(ReadyTabs) > at;
    const [seen, setSeen] = useState(focused);
    if ((focused || due) && !seen) setSeen(true);
    const [gate] = useState(() => makeGate());
    useEffect(() => gate.set(focused), [gate, focused]);
    return <GateContext.Provider value={gate}>{seen ? <Page /> : null}</GateContext.Provider>;
  };
}
