// The machine switch (S46): each machine (pc, the Mac) runs its own
// `observatory serve` behind its own tailnet address, and the page on one
// lists the others (`--peer`, serve/machines.rs). Tapping one goes to its
// page, which shows that machine's threads. One that's asleep or whose
// server is off says so, in amber, with a Retry that looks again at once;
// hovering says what the last look saw (machineHealth.ts). It shows only
// when there's another machine to go to.
//
// The Mac app shows it too (S47), lit on This Mac (or the name Settings ›
// Machines gives it): the other machines come from its prefs, Rust asks
// whether each answers (no CORS from the app's own origin), and a click
// opens that machine's page in a window of its own (machine_window.rs).
import { explain, isTrouble, offersRetry, stateLabel } from "../nebula/machineHealth";
import { checkNow, openMachine, useHealth, useMachines, useWatch } from "./machineWatch";
import "./machines.css";

export function MachineSwitch() {
  const machines = useMachines();
  const health = useHealth();
  const peers = machines?.peers ?? [];
  useWatch(peers);

  if (!peers.length || !machines) return null;
  return (
    <nav className="machine-switch" aria-label="Machines">
      <span className="machine is-here" aria-current="page">
        <i className="machine-dot is-connected" />
        {machines.here}
      </span>
      {peers.map((p) => {
        const h = health[p.url];
        const state = h?.state ?? "checking";
        const label = stateLabel(state);
        const tip = explain(p.name, h);
        return offersRetry(h) ? (
          <span key={p.url} className={`machine${isTrouble(state) ? " is-trouble" : ""}`} title={tip}>
            <i className={`machine-dot is-${state}`} />
            <span className="machine-label">
              {p.name} · {label}
            </span>
            <button
              type="button"
              className="machine-retry"
              disabled={h?.busy}
              onClick={() => void checkNow(p.url, true)}
              aria-label={`Retry ${p.name}`}
              title={`${tip} Look again now.`}
            >
              {h?.busy ? "Checking…" : "Retry"}
            </button>
          </span>
        ) : (
          // A button, not a link: the app opens links in a new tab.
          <button key={p.url} type="button" className="machine" title={`${tip} Open ${p.name}'s threads.`} onClick={() => openMachine(p)}>
            <i className={`machine-dot is-${state}`} />
            {label ? `${p.name} · ${label}` : p.name}
          </button>
        );
      })}
    </nav>
  );
}
