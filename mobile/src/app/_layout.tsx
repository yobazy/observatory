// The app's frame: dark, native stack navigation, and the paired machines read from the keychain at start.
import { useEffect } from "react";
import { View } from "react-native";
import { DarkTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { boot } from "@/nebula/boot";
import { Toast } from "@/components/Toast";
import { C } from "@/theme";

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: C.night, card: C.panel, text: C.text, border: C.line, primary: C.accent, notification: C.waiting },
};

export default function Layout() {
  useEffect(() => {
    void boot();
  }, []);
  return (
    <SafeAreaProvider>
      <ThemeProvider value={theme}>
        <StatusBar style="light" />
        <View style={{ flex: 1, backgroundColor: C.night }}>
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
            <Stack.Screen name="index" options={{ title: "Observatory", headerLargeTitle: true }} />
            <Stack.Screen name="thread/[id]" options={{ title: "" }} />
            <Stack.Screen name="terminal/[id]" options={{ title: "Terminal" }} />
            <Stack.Screen name="changes/[id]" options={{ title: "Changes" }} />
            <Stack.Screen name="files/[id]" options={{ title: "Files" }} />
            <Stack.Screen name="file" options={{ title: "" }} />
            <Stack.Screen name="pair" options={{ title: "Pair a machine", presentation: "modal" }} />
            <Stack.Screen name="hosts" options={{ title: "Machines", presentation: "modal" }} />
            <Stack.Screen name="projects" options={{ title: "Projects" }} />
            <Stack.Screen name="add" options={{ title: "Add project", presentation: "modal" }} />
            <Stack.Screen name="usage" options={{ title: "Usage" }} />
            <Stack.Screen name="new" options={{ title: "New task", presentation: "formSheet", sheetGrabberVisible: true, sheetAllowedDetents: [0.75, 1] }} />
          </Stack>
          <Toast />
        </View>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
