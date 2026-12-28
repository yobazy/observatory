// ＋ in Tasks' and Projects' headers: a task, a project, or a terminal on one
// of your machines.
import { router } from "expo-router";
import { openShellAt } from "@/nebula/shellNav";
import { useApp, useSockets } from "@/nebula/store";
import { toast } from "@/nebula/toast";
import type { Tool } from "./tools";

export function usePlus(): Tool {
  const sockets = useSockets();
  const hosts = useApp((s) => s.hosts);
  return {
    id: "plus",
    symbol: "plus",
    glyph: "plus",
    label: "New task, project or terminal",
    strong: true,
    menu: [
      [
        { label: "New task", symbol: "square.and.pencil", onPress: () => router.push("/new") },
        { label: "Add project", note: "Folder, clone or new", symbol: "folder.badge.plus", onPress: () => router.push("/add") },
      ],
      hosts.map((h) => ({
        label: `Terminal on ${h.name}`,
        symbol: "terminal",
        note: sockets[h.id] === "up" ? undefined : "Not reached",
        onPress: () => (sockets[h.id] === "up" ? void openShellAt({ hostId: h.id, hostName: h.name, where: "machine" }) : toast(`Can't reach ${h.name} now`)),
      })),
    ],
  };
}
