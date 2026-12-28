// The way to Settings: a gear in Home's header, with how many things there
// want you (a machine not reached, an app update ready). Home's tab says the
// same number, so it's seen from the other tabs too.
import { router } from "expo-router";
import { useApp, useSockets } from "@/nebula/store";
import { useUpdateReady } from "@/lib/updater";
import type { Tool } from "./tools";

export function useSettingsCount(): number {
  const sockets = useSockets();
  const hosts = useApp((s) => s.hosts);
  const update = useUpdateReady();
  return hosts.filter((h) => sockets[h.id] === "down" || sockets[h.id] === "revoked").length + (update ? 1 : 0);
}

export function useSettingsTool(): Tool {
  const n = useSettingsCount();
  return { id: "settings", symbol: "gearshape", glyph: "gear", label: n ? `Settings, ${n} to look at` : "Settings", badge: n || undefined, onPress: () => router.push("/settings") };
}
