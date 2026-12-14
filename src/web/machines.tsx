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
// whether each answers (no CORS from the app's own origin). Its list holds
// every machine's threads (S44, hubs.ts), so a click filters the list to that
// machine, and a second shows them all again; right-click still opens the
// machine's own page in a window of its own (machine_window.rs).
import { explain, isTrouble, offersRetry, stateLabel } from "../nebula/machineHealth";
import { checkNow, openMachine, openMachineWindow, useHealth, useMachines, useWatch } from "./machineWatch";
import { useState } from "react";
import { setState, useAppState } from "../nebula/store";
import { HERE } from "../nebula/remote";
import type { Peer } from "../nebula/machines";
import { ContextMenu } from "../components/Menu";
import { IS_WEB } from "./platform";
import "./machines.css";

export function MachineSwitch() {
  const machines = useMachines();
  const health = useHealth();
  const { machineFilter } = useAppState();
  const [menu, setMenu] = useState<{ peer: Peer; x: number; y: number } | null>(null);
  const peers = machines?.peers ?? [];
  useWatch(peers);

  if (!peers.length || !machines) return null;
  // The Mac app lists every machine's threads (S44): a chip filters the list
  // to its machine, and a second click shows them all again.
  const lit = (name: string | null) => (IS_WEB ? name === null : machineFilter === (name ?? HERE));
  const onMenu = (e: React.MouseEvent, peer: Peer) => {
    if (IS_WEB) return;
    e.preventDefault();
    setMenu({ peer, x: e.clientX, y: e.clientY });
  };
  return (
    <nav className="machine-switch" aria-label="Machines">
      {IS_WEB ? (
        <span className="machine is-here" aria-current="page">
          <i className="machine-dot is-connected" />
          {machines.here}
        </span>
      ) : (
        <button
          type="button"
          className={`machine is-here${lit(null) ? " is-on" : ""}`}
          aria-pressed={lit(null)}
          title={lit(null) ? "Show every machine's threads again" : `Show only ${machines.here}'s own threads`}
          onClick={() => setState((s) => ({ view: "sessions", machineFilter: s.machineFilter === HERE ? null : HERE }))}
        >
          <i className="machine-dot is-connected" />
          {machines.here}
        </button>
      )}
      {peers.map((p) => {
        const h = health[p.url];
        const state = h?.state ?? "checking";
        const label = stateLabel(state);
        const tip = explain(p.name, h);
        return offersRetry(h) ? (
          <span key={p.url} className={`machine${isTrouble(state) ? " is-trouble" : ""}${lit(p.name) ? " is-on" : ""}`} title={tip} onContextMenu={(e) => onMenu(e, p)}>
            <i className={`machine-dot is-${state}`} />
            {IS_WEB ? (
              <span className="machine-label">
                {p.name} · {label}
              </span>
            ) : (
              // Its rows stay, as last seen: it filters the list like any chip.
              <button
                type="button"
                className="machine-label is-filter"
                aria-pressed={lit(p.name)}
                title={lit(p.name) ? "Show every machine's threads again" : `${tip} Show only ${p.name}'s threads.`}
                onClick={() => openMachine(p, true)}
              >
                {p.name} · {label}
              </button>
            )}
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
          <button
            key={p.url}
            type="button"
            className={`machine${lit(p.name) ? " is-on" : ""}`}
            aria-pressed={IS_WEB ? undefined : lit(p.name)}
            title={IS_WEB ? `${tip} Open ${p.name}'s threads.` : lit(p.name) ? "Show every machine's threads again" : `${tip} Show only ${p.name}'s threads; right-click for its own window.`}
            onClick={() => openMachine(p, true)}
            onContextMenu={(e) => onMenu(e, p)}
          >
            <i className={`machine-dot is-${state}`} />
            {label ? `${p.name} · ${label}` : p.name}
          </button>
        );
      })}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={`${menu.peer.name} actions`}
          onClose={() => setMenu(null)}
          items={[
            { label: `Show only ${menu.peer.name}'s threads`, run: () => openMachine(menu.peer) },
            { label: `Open ${menu.peer.name}'s own window`, run: () => openMachineWindow(menu.peer) },
          ]}
        />
      )}
    </nav>
  );
}
