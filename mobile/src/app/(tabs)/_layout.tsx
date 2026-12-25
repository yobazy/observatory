// The tabs (S75), as Orca's mobile Home has them: Home (S172), Chat (S97), Tasks (S96),
// Decisions (S83), Projects, Settings (Usage opens from Settings since
// S83), with our own bar
// (components/TabBar.tsx). Each tab is kept once drawn; the ones not seen yet
// are drawn one at a time once the app has settled, so the first visit to one
// never opens on a blank page. Each draws its own header.
import { startTransition, useEffect, useState, type ReactElement } from "react";
import { useIsFocused } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { useReduceMotion } from "@/lib/motion";
import { SPRING } from "@/lib/joy";
import { AppMover } from "@/components/AppMover";
import { AssistantNotes } from "@/components/AssistantNotes";
import { TabBar } from "@/components/TabBar";
import { usePipelinesFeed } from "@/nebula/pipelines";
import { GateContext, makeGate } from "@/nebula/asleep";
import { C } from "@/theme";

/** Drawn as a transition, so a touch or an event goes ahead of it. Time for the first tab to be read and drawn, then between the others. */
const SETTLE_MS = 1_500;
const NEXT_MS = 600;
const TABS = [
  { name: "index", title: "Home" },
  { name: "chat", title: "Chat" },
  { name: "tasks", title: "Tasks" },
  { name: "decisions", title: "Decisions" },
  { name: "projects", title: "Projects" },
  { name: "settings", title: "Settings" },
];

/** A tab, asleep while it isn't the one in front (asleep.ts). It's drawn
 *  once before that counts, so it opens on what there is. */
function Tab({ children }: { children: ReactElement }) {
  const focused = useIsFocused();
  const [gate] = useState(() => makeGate());
  useEffect(() => gate.set(focused), [gate, focused]);
  return <GateContext.Provider value={gate}>{children}</GateContext.Provider>;
}

const inTab = ({ children }: { children: ReactElement }) => <Tab>{children}</Tab>;

export default function TabsLayout() {
  const [ready, setReady] = useState(0);
  useEffect(() => {
    if (ready >= TABS.length) return;
    const t = setTimeout(() => startTransition(() => setReady(ready + 1)), ready ? NEXT_MS : SETTLE_MS);
    return () => clearTimeout(t);
  }, [ready]);
  // Each machine's failing pipelines (S148), for Tasks and Next.
  usePipelinesFeed();
  const still = useReduceMotion();
  return (
    <>
    <AssistantNotes />
    <AppMover />
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenLayout={inTab}
      // Switching tabs crossfades on the ui spring (the desktop's page switch).
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: C.night },
        animation: still ? "none" : "fade",
        transitionSpec: still ? undefined : { animation: "spring", config: SPRING.ui },
      }}
    >
      {TABS.map((t, i) => (
        <Tabs.Screen key={t.name} name={t.name} options={{ title: t.title, lazy: i >= ready }} />
      ))}
    </Tabs>
    </>
  );
}
