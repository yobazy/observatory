// The app's frame: the theme picked (theme.ts), native stack navigation over the tabs (S75), and
// the paired machines read from the keychain at start. A machine's thread,
// terminal, changes and files sit on this stack, above the tab bar.
import { UNDER } from "@/components/TabPage";
import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useAutocleanNote } from "@/nebula/autocleanNote";
import { boot } from "@/nebula/boot";
import { Arrived } from "@/components/AppMover";
import { noteTouch } from "@/nebula/appSaid";
import { LEAVES } from "@/components/Cancel";
import { Toast } from "@/components/Toast";
import { ThreadSettings } from "@/components/ThreadSettings";
import { BugReport } from "@/components/BugReport";
import { useMetricsNav } from "@/metrics/phone";
import { useStatusHaptics } from "@/lib/motion";
import { useFollowSystem } from "@/lib/followSystem";
import { C, isLight } from "@/theme";

const base = isLight ? DefaultTheme : DarkTheme;
const theme = {
  ...base,
  colors: { ...base.colors, background: C.night, card: C.panel, text: C.text, border: C.line, primary: C.accent, notification: C.waiting },
};

export default function Layout() {
  useMetricsNav();
  useStatusHaptics();
  useAutocleanNote();
  useFollowSystem();
  useEffect(() => {
    void boot();
  }, []);
  return (
    <SafeAreaProvider>
      <ThemeProvider value={theme}>
        <StatusBar style={isLight ? "dark" : "light"} />
        {/* A touch anywhere since you wrote: the assistant leaves the screen be (S175). */}
        <GestureHandlerRootView style={{ flex: 1, backgroundColor: C.night }} onStartShouldSetResponderCapture={() => (noteTouch(), false)}>
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: C.night },
              headerTintColor: C.accent,
              headerTitleStyle: { color: C.text, fontWeight: "600" },
              headerShadowVisible: false,
              contentStyle: { backgroundColor: C.night },
              headerBackButtonDisplayMode: "minimal",
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false, title: "Home" }} />
            <Stack.Screen name="h/[host]/thread/[id]" options={{ title: "" }} />
            <Stack.Screen name="h/[host]/terminal/[id]" options={{ title: "Terminal" }} />
            <Stack.Screen name="h/[host]/changes/[id]" options={{ title: "Changes" }} />
            <Stack.Screen name="h/[host]/files/[id]" options={{ title: "Files" }} />
            <Stack.Screen name="h/[host]/file" options={{ title: "" }} />
            <Stack.Screen name="h/[host]/preview" options={{ title: "" }} />
            <Stack.Screen name="usage" options={{ ...UNDER, title: "Usage" }} />
            {/* S205: opened from Home. One of it at most: a note, or the assistant itself, can ask for it again. */}
            <Stack.Screen name="chat" dangerouslySingular options={{ title: "Assistant" }} />
            <Stack.Screen name="chats" options={{ title: "Chats" }} />
            <Stack.Screen name="week" options={{ ...UNDER, title: "Your week" }} />
            {/* S95: the settings for every thread, a project's, and the list of projects. */}
            <Stack.Screen name="every" options={{ ...UNDER, title: "Thread defaults" }} />
            <Stack.Screen name="projects-settings" options={{ ...UNDER, title: "Projects" }} />
            <Stack.Screen name="project-settings" options={{ ...UNDER, title: "" }} />
            {/* S98: quiet hours, what pushes at once, check-ins and the brief. */}
            <Stack.Screen name="notifications" options={{ ...UNDER, title: "Notifications" }} />
            <Stack.Screen name="channel" options={{ title: "" }} />
            <Stack.Screen name="thread/[id]" options={{ title: "" }} />
            <Stack.Screen name="pair" options={{ title: "Pair a machine", presentation: "modal", ...LEAVES }} />
            <Stack.Screen name="add" options={{ title: "Add project", presentation: "modal", ...LEAVES }} />
            {/* One New task form at most: going to it again (a failed Start's
                toast, Edit) brings the open one forward rather than a second
                that could start the same task again. */}
            <Stack.Screen name="new" dangerouslySingular options={{ title: "New task", presentation: "modal", ...LEAVES }} />
          </Stack>
          <Arrived />
          <ThreadSettings />
          {/* A screenshot, or Settings › Report a bug: the report sheet. */}
          <BugReport />
          <Toast />
        </GestureHandlerRootView>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
