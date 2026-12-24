// The tabs (S75), as Orca's mobile Home has them: Home (S172), Chat (S97), Tasks (S96),
// Decisions (S83), Projects, Settings (Usage opens from Settings since
// S83), with our own bar
// (components/TabBar.tsx). Each tab mounts on its first visit and is kept;
// each draws its own header.
import { Tabs } from "expo-router/js-tabs";
import { useReduceMotion } from "@/lib/motion";
import { SPRING } from "@/lib/joy";
import { AssistantNotes } from "@/components/AssistantNotes";
import { TabBar } from "@/components/TabBar";
import { usePipelinesFeed } from "@/nebula/pipelines";
import { C } from "@/theme";

export default function TabsLayout() {
  // Each machine's failing pipelines (S148), for Tasks and Next.
  usePipelinesFeed();
  const still = useReduceMotion();
  return (
    <>
      <AssistantNotes />
      <Tabs
        tabBar={(props) => <TabBar {...props} />}
        // Switching tabs crossfades on the ui spring (the desktop's page switch).
        screenOptions={{
          headerShown: false,
          lazy: true,
          sceneStyle: { backgroundColor: C.night },
          animation: still ? "none" : "fade",
          transitionSpec: still ? undefined : { animation: "spring", config: SPRING.ui },
        }}
      >
        <Tabs.Screen name="index" options={{ title: "Home" }} />
        <Tabs.Screen name="chat" options={{ title: "Chat" }} />
        <Tabs.Screen name="tasks" options={{ title: "Tasks" }} />
        <Tabs.Screen name="decisions" options={{ title: "Decisions" }} />
        <Tabs.Screen name="projects" options={{ title: "Projects" }} />
        <Tabs.Screen name="settings" options={{ title: "Settings" }} />
      </Tabs>
    </>
  );
}
