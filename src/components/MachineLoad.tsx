// A machine's memory and disk free, and the heavy steps under way on it
// (S155), under its name in the status bar's Machines item and in Settings ›
// Machines. Amber where that's low enough to hold new tasks back.
import { healthParts, heavyLine } from "../nebula/machineLoad";
import { STALE_MS, useLoads, type Machine } from "../nebula/machineLoadWatch";
import "../web/machines.css";

/** Nothing when it can't be read: an older server, or one that's away. */
export function MachineLoadLine({ machine, className = "" }: { machine: Machine; className?: string }) {
  const r = useLoads([machine]).get(machine);
  if (!r?.load || Date.now() - r.at > STALE_MS) return null;
  const heavy = heavyLine(r.load.heavy);
  return (
    <span className={`machine-load ${className}`} data-search-skip>
      {healthParts(r.load).map((p) => (
        <span key={p.text} className={p.low ? "is-low" : undefined} title={p.low ? "Low: new tasks for this machine wait" : undefined}>
          {p.text}
        </span>
      ))}
      {heavy && <span title="Full builds and test runs take turns on each machine">{heavy}</span>}
    </span>
  );
}
