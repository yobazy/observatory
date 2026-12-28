// The tabs (S75): Home (S172), Chat (S97), Tasks (S96), Decisions (S83) and
// Projects. On the iPhone the bar is iOS's own, with its symbols and glass;
// the web preview has ours (components/TabBar.tsx). Settings is behind the
// gear on Home. Each page draws its own header (TabPage.tsx).
import { Platform } from "react-native";
import { Tabs } from "expo-router/js-tabs";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { useReduceMotion } from "@/lib/motion";
import { SPRING } from "@/lib/joy";
import { ReadyTabs, TABS, useReadyTabs, type TabId } from "@/lib/tabs";
import { AppMover } from "@/components/AppMover";
import { AssistantNotes } from "@/components/AssistantNotes";
import { TabBar } from "@/components/TabBar";
import { useSettingsCount } from "@/components/SettingsButton";
import { useWaitingNow } from "@/nebula/decisions";
import { usePipelinesFeed } from "@/nebula/pipelines";
import { C } from "@/theme";

/** Each tab's symbol, idle and on. */
const SYMBOL = {
  index: { default: "house", selected: "house.fill" },
  chat: { default: "bubble.left", selected: "bubble.left.fill" },
  tasks: { default: "checklist", selected: "checklist" },
  decisions: { default: "checkmark.square", selected: "checkmark.square.fill" },
  projects: { default: "square.stack", selected: "square.stack.fill" },
} as const satisfies Record<TabId, object>;

export default function TabsLayout() {
  const ready = useReadyTabs();
  // Each machine's failing pipelines (S148), for Tasks and Next.
  usePipelinesFeed();
  return (
    <ReadyTabs.Provider value={ready}>
      <AssistantNotes />
      <AppMover />
      {Platform.OS === "ios" ? <SystemTabs /> : <OwnTabs />}
    </ReadyTabs.Provider>
  );
}

function SystemTabs() {
  // Waiting now only (Decisions round 2), and what the gear on Home says.
  const badges: Partial<Record<TabId, number>> = { decisions: useWaitingNow(), index: useSettingsCount() };
  return (
    <NativeTabs tintColor={C.accent} badgeBackgroundColor={C.waiting} minimizeBehavior="never">
      {TABS.map((t) => (
        <NativeTabs.Trigger key={t.name} name={t.name} disableAutomaticContentInsets disableScrollToTop contentStyle={{ backgroundColor: C.night }}>
          <NativeTabs.Trigger.Icon sf={SYMBOL[t.name]} />
          <NativeTabs.Trigger.Label>{t.title}</NativeTabs.Trigger.Label>
          {badges[t.name] ? <NativeTabs.Trigger.Badge>{String(badges[t.name])}</NativeTabs.Trigger.Badge> : null}
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}

function OwnTabs() {
  const still = useReduceMotion();
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      // Switching tabs crossfades on the ui spring (the desktop's page switch).
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: C.night },
        animation: still ? "none" : "fade",
        transitionSpec: still ? undefined : { animation: "spring", config: SPRING.ui },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{ title: t.title, lazy: false }} />
      ))}
    </Tabs>
  );
}
