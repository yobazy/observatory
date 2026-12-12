// The tabs (S75), as Orca's mobile Home has them: Home, Projects, Usage,
// Machines, with our own bar (components/TabBar.tsx). Each tab mounts on its
// first visit and is kept; each draws its own header.
import { Tabs } from "expo-router/js-tabs";
import { TabBar } from "@/components/TabBar";
import { C } from "@/theme";

export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, lazy: true, sceneStyle: { backgroundColor: C.night } }}
    >
      <Tabs.Screen name="index" options={{ title: "Home" }} />
      <Tabs.Screen name="projects" options={{ title: "Projects" }} />
      <Tabs.Screen name="usage" options={{ title: "Usage" }} />
      <Tabs.Screen name="machines" options={{ title: "Machines" }} />
    </Tabs>
  );
}
