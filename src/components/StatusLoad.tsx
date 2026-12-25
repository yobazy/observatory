// The status bar's load item: each machine's CPU and memory as two small bars,
// amber when nearly full and red when over. Resting the pointer on it shows
// the numbers; a click keeps them open, with the way to Activity.
import { useContext, useEffect, useRef, useState } from "react";
import { useLoads } from "../nebula/machineLoadWatch";
import { setState } from "../nebula/store";
import { MachineMeters, METER_LABEL, MeterBar, metersOf, useLoadMachines } from "./MachineMeters";
import { ItemContext, PopHead, Popover } from "./StatusParts";

const EVERY_MS = 10_000;
const OPEN_EVERY_MS = 4_000;
/** Long enough not to open as the pointer passes, or shut on the way up to it. */
const REST_MS = 150;

export function LoadItem() {
  const { open, other, toggle, close, anchor } = useContext(ItemContext);
  const [peek, setPeek] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const machines = useLoadMachines();
  const readings = useLoads(machines.map((m) => m.machine), EVERY_MS);
  useEffect(() => () => clearTimeout(timer.current), []);
  const rest = (on: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPeek(on), REST_MS);
  };
  const shut = () => {
    clearTimeout(timer.current);
    setPeek(false);
    close();
  };

  const rows = machines.flatMap((m) => {
    const list = metersOf(readings.get(m.machine));
    return list?.length ? [{ ...m, list }] : [];
  });
  if (!rows.length) return null;
  const words = rows.map((r) => `${r.name}: ${r.list.map((m) => `${METER_LABEL[m.id]} ${m.value}`).join(", ")}`).join(". ");
  return (
    <span onMouseEnter={() => rest(true)} onMouseLeave={() => rest(false)}>
      <button className={`status-item status-load${open ? " is-open" : ""}`} onClick={toggle} aria-expanded={open} aria-label={`CPU and memory. ${words}`}>
        {rows.map((r) => (
          <span key={r.machine ?? ""} className="status-load-machine">
            <span className="status-count">{r.name}</span>
            {r.list.map((m) => (
              <span key={m.id} className="status-load-meter">
                {METER_LABEL[m.id]}
                <MeterBar meter={m} />
              </span>
            ))}
          </span>
        ))}
      </button>
      {(open || (peek && !other)) && (
        <Popover anchor={anchor} onClose={shut} className="load-pop">
          <PopHead>CPU and memory</PopHead>
          <MachineMeters every={OPEN_EVERY_MS} />
          <div className="status-pop-actions">
            <button
              className="btn btn-sm"
              onClick={() => {
                shut();
                setState({ view: "activity" });
              }}
            >
              Open Activity <kbd>⌥⌘U</kbd>
            </button>
          </div>
        </Popover>
      )}
    </span>
  );
}
