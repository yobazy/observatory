// What a row held on Home or Tasks offers: its thread's actions.
import type { OfItem } from "@shared/nebula/hostItems";
import type { Task } from "@shared/nebula/taskStates";
import { useApp } from "@/nebula/store";
import { threadActions } from "@/nebula/threadActions";
import { Sheet } from "./Sheet";

export function ThreadSheet({ held, onClose }: { held: (Task & { item?: OfItem }) | null; onClose(): void }) {
  const hosts = useApp((s) => s.hosts);
  return (
    <Sheet
      open={!!held}
      title={held ? `${held.agent.name} · ${held.hostName}` : undefined}
      groups={held ? threadActions(held.hostId, held.item?.lead ?? held.agent, { here: "list", whole: held.item?.members, machine: hosts.find((h) => h.id === held.hostId)?.machine ?? held.hostName }) : []}
      onClose={onClose}
    />
  );
}
