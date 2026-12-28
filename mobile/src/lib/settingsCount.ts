// How many things in Settings want you, for its tab: a machine not reached,
// an app update ready.
import { useApp, useSockets } from "@/nebula/store";
import { useUpdateReady } from "@/lib/updater";

export function useSettingsCount(): number {
  const sockets = useSockets();
  const hosts = useApp((s) => s.hosts);
  const update = useUpdateReady();
  return hosts.filter((h) => sockets[h.id] === "down" || sockets[h.id] === "revoked").length + (update ? 1 : 0);
}
