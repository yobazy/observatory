// Why a machine is out of reach, for the places that say so: the lost line in
// the list and a thread's header (MachineTag.tsx), and the card over the reply
// box (reader/OfflineCard.tsx). One rule, so they never disagree.
import { useSyncExternalStore } from "react";
import type { Health } from "../nebula/machineHealth";
import { useLowWhenLost } from "../nebula/machineLoadWatch";
import { blameMemory } from "../nebula/offlineThread";
import { useHealth, useWatch } from "../web/machineWatch";

const onLine = (l: () => void) => {
  window.addEventListener("online", l);
  window.addEventListener("offline", l);
  return () => {
    window.removeEventListener("online", l);
    window.removeEventListener("offline", l);
  };
};

/** The machine's last look (asleep, server off), kept current while the
 *  caller shows; whether this Mac has a network; and whether low memory is
 *  the reason to give. */
export function useLostWhy(machine: string, url: string | undefined): { health: Health | undefined; online: boolean; lowMemory: boolean } {
  useWatch(url ? [{ name: machine, url }] : []);
  const health = useHealth()[url ?? ""];
  const online = useSyncExternalStore(onLine, () => navigator.onLine);
  const low = useLowWhenLost(machine);
  return { health, online, lowMemory: blameMemory(low, health, online) };
}
