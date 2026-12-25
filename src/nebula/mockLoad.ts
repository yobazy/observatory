// The browser preview's machines: this one with room for the demo's five
// threads and no more, pc with plenty. `?load=memory`, `?load=disk`
// and `?load=cpu` run pc short of one, and give it a build under way with one waiting.
// Never loaded in the app.
import { GB, type MachineLoad } from "./machineLoad.ts";

export function mockLoad(machine: string | null, folders: string[]): MachineLoad {
  const low = new URLSearchParams(location.search).get("load");
  const disk = (free: number, total: number) => folders.map((path) => ({ path, total: total * GB, free: free * GB }));
  const none = { running: [], waiting: [] };
  if (!machine)
    return {
      cpus: 8,
      cpu: { used: 0.31, load: 2.9 },
      memory: { total: 16 * GB, available: 6.2 * GB, swap_total: 2 * GB, swap_free: 1.1 * GB },
      disks: disk(212, 494),
      heavy: none,
    };
  const step = (what: string, place: string, ago: number) => ({ pid: 1, what, place, since: Date.now() - ago * 60_000 });
  return {
    cpus: 16,
    gpu_free: 12 * GB,
    cpu: low === "cpu" ? { used: 0.98, load: 41 } : { used: 0.84, load: 15 },
    memory: { total: 31 * GB, available: (low === "memory" ? 2 : 13) * GB, swap_total: 8 * GB, swap_free: low === "memory" ? 0 : 5 * GB },
    disks: disk(low === "disk" ? 12 : 97, 488),
    heavy: low ? { running: [step("cargo test", "nightly-reindex", 2)], waiting: [step("cargo build", "render-farm", 1)] } : none,
  };
}
