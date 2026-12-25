// Each machine's CPU and memory as bars that fill, with their numbers: at the
// top of Activity, and in the popover of the status bar's load item.
import { meters, type Meter } from "../nebula/machineLoad";
import { STALE_MS, useLoads, type Machine, type Reading } from "../nebula/machineLoadWatch";
import { IS_WEB } from "../web/platform";
import { useMachines } from "../web/machineWatch";
import "./machineMeters.css";

/** This machine and the others, by the name each reading goes by. A web page
 *  is one machine's own: it can't ask another. */
export function useLoadMachines(): { machine: Machine; name: string }[] {
  const machines = useMachines();
  const peers = IS_WEB ? [] : (machines?.peers ?? []);
  return [{ machine: null, name: machines?.here ?? "This machine" }, ...peers.map((p) => ({ machine: p.name, name: p.name }))];
}

/** A machine's meters: undefined before its first reading, null when it
 *  can't be read. */
export function metersOf(r: Reading | undefined): Meter[] | null | undefined {
  if (!r) return undefined;
  return r.load && Date.now() - r.at < STALE_MS ? meters(r.load) : null;
}

export const METER_LABEL: Record<Meter["id"], string> = { cpu: "CPU", memory: "RAM" };

export function MeterBar({ meter }: { meter: Meter }) {
  return (
    <span className={`mm-bar is-${meter.level}`} aria-hidden>
      <span style={{ transform: `scaleX(${Math.max(0.03, meter.share)})` }} />
    </span>
  );
}

export function MachineMeters({ every }: { every: number }) {
  const machines = useLoadMachines();
  const readings = useLoads(machines.map((m) => m.machine), every);
  return (
    <ul className="mm-list">
      {machines.map(({ machine, name }) => {
        const list = metersOf(readings.get(machine));
        return (
          <li key={machine ?? ""} className="mm-machine">
            <span className="mm-name">{name}</span>
            {!list?.length ? (
              <span className="mm-quiet">{list === undefined ? "Reading…" : "Can't be read right now"}</span>
            ) : (
              <>
                {list.map((m) => (
                  <span key={m.id} className={`mm-meter is-${m.level}`}>
                    <span className="mm-label">{METER_LABEL[m.id]}</span>
                    <MeterBar meter={m} />
                    <span className="mm-value">{m.value}</span>
                    <span className="mm-detail">{m.detail}</span>
                  </span>
                ))}
                {!list.some((m) => m.id === "cpu") && <span className="mm-quiet">Its CPU shows once Observatory is updated there</span>}
                {list.map((m) => m.note && <span key={m.id} className="mm-note">{m.note}</span>)}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
