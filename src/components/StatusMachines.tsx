// The status bar's Machines item: each other machine's state at a glance,
// and in its popover a row per machine with Retry (asleep, server off) or
// Open, as Orca's SSH segment has its hosts with Connect
// (src/renderer/src/components/status-bar/host-connections/SshStatusSegment.tsx).
// Only there when Settings › Machines lists another machine.
import { useContext } from "react";
import { openSettings } from "../nebula/store";
import { explain, isTrouble, offersRetry, stateLabel, type MachineState } from "../nebula/machineHealth";
import { checkNow, openMachine, openMachineWindow, useHealth, useMachines, useWatch } from "../web/machineWatch";
import { IS_WEB } from "../web/platform";
import { Item, ItemContext, PopHead } from "./StatusParts";

export function MachinesItem() {
  const { close } = useContext(ItemContext);
  const machines = useMachines();
  const health = useHealth();
  const peers = machines?.peers ?? [];
  useWatch(peers);
  if (!machines || !peers.length) return null;

  const states: MachineState[] = peers.map((p) => health[p.url]?.state ?? "checking");
  const trouble = states.filter(isTrouble).length;
  const up = states.filter((s) => s === "connected").length;
  const worst = states.find(isTrouble) ?? states.find((s) => s !== "connected") ?? "connected";
  const one = peers.length === 1 ? peers[0] : null;
  const label = one
    ? stateLabel(states[0])
      ? `${one.name} · ${stateLabel(states[0])}`
      : one.name
    : trouble
      ? `${trouble} of ${peers.length} machines down`
      : `${up} of ${peers.length} machines`;
  return (
    <Item
      icon={<i className={`machine-dot is-${worst}`} />}
      tone={trouble ? "warn" : undefined}
      title={one ? explain(one.name, health[one.url]) : "Whether your other machines' Observatory answers"}
      label={label}
    >
      <PopHead>Machines</PopHead>
      <ul className="status-list">
        <li className="status-row is-static">
          <i className="machine-dot is-connected" aria-hidden />
          <span className="status-row-name">{machines.here}</span>
          <span className="status-row-meta">this one</span>
        </li>
        {peers.map((p, i) => {
          const h = health[p.url];
          const s = states[i];
          const tip = explain(p.name, h);
          const version = h?.probe?.state === "connected" ? h.probe.version : undefined;
          return (
            <li key={p.url} className={`status-row is-static${isTrouble(s) ? " is-trouble" : ""}`} title={tip}>
              <i className={`machine-dot is-${s}`} aria-hidden />
              <span className="status-row-name">{p.name}</span>
              <span className="status-row-meta">{stateLabel(s) || (version ? `v${version}` : "connected")}</span>
              {offersRetry(h) ? (
                <button className="btn btn-sm" disabled={h?.busy} onClick={() => void checkNow(p.url, true)} aria-label={`Retry ${p.name}`}>
                  {h?.busy ? "Checking…" : "Retry"}
                </button>
              ) : (
                <>
                  <button
                    className="btn btn-sm"
                    disabled={s !== "connected"}
                    onClick={() => {
                      close();
                      openMachine(p);
                    }}
                    aria-label={IS_WEB ? `Open ${p.name}` : `Show only ${p.name}'s threads`}
                    title={IS_WEB ? undefined : `Filter the list to ${p.name}'s threads`}
                  >
                    {IS_WEB ? "Open" : "Show"}
                  </button>
                  {!IS_WEB && (
                    <button
                      className="btn btn-sm"
                      disabled={s !== "connected"}
                      onClick={() => {
                        close();
                        openMachineWindow(p);
                      }}
                      title={`Open ${p.name}'s own window`}
                      aria-label={`Open ${p.name}'s own window`}
                    >
                      Window
                    </button>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {peers.map((p, i) =>
        isTrouble(states[i]) ? (
          <p key={p.url} className="status-note">
            {explain(p.name, health[p.url])}
          </p>
        ) : null,
      )}
      {!IS_WEB && (
        <div className="status-pop-actions">
          <button
            className="btn btn-sm"
            onClick={() => {
              close();
              openSettings({ tab: "Machines", row: "machines" });
            }}
          >
            Manage machines…
          </button>
        </div>
      )}
    </Item>
  );
}
