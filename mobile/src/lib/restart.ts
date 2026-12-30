// The app started again where it is, for a theme (its styles are built once,
// at launch) with nothing typed lost.
import { DevSettings, Platform } from "react-native";
import * as Updates from "expo-updates";
import { flushMetrics } from "@/metrics/track";
import { keepNow } from "@/nebula/keep";
import { toast } from "@/nebula/toast";

export async function restart() {
  await Promise.all([flushMetrics().catch(() => {}), keepNow()]);
  if (Platform.OS === "web") return void globalThis.location?.reload();
  try {
    await Updates.reloadAsync();
  } catch {
    // A debug build reloads its bundle; anything else on its next start.
    if (__DEV__) DevSettings.reload();
    else toast("Saved. It shows next time the app starts.");
  }
}
