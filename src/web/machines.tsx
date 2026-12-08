// The machine switch (S46): each machine (pc, the Mac) runs its own
// `observatory serve` behind its own tailnet address, and the page on one
// lists the others (`--peer`, serve/machines.rs). Tapping one goes to its
// page, which shows that machine's threads; a machine that doesn't answer
// (the Mac asleep, its server off) says so and can't be tapped. Only the web
// build shows it, and only when the server names another machine.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_WEB } from "./platform";
import "./machines.css";

type Peer = { name: string; url: string };
type Machines = { here: string; peers: Peer[] };
type Reach = "checking" | "up" | "down";

/** Long enough for a phone on cellular; a sleeping Mac never answers. */
const PROBE_MS = 5000;
const RECHECK_MS = 30_000;

/** Whether the other machine's Observatory answers its `/alive`, which lets
 *  its peers read the answer. A sleeping machine never answers; an awake one
 *  with its server off answers through tailscale serve with an error. */
export async function probe(url: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), PROBE_MS);
  try {
    const res = await fetcher(`${url}/alive`, { cache: "no-store", signal: ctl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function MachineSwitch() {
  const [machines, setMachines] = useState<Machines | null>(null);
  const [reach, setReach] = useState<Record<string, Reach>>({});

  useEffect(() => {
    if (!IS_WEB) return;
    let alive = true;
    const load = () =>
      invoke<Machines>("machines").then(
        (m) => alive && setMachines(m),
        () => alive && setTimeout(load, 3000),
      );
    void load();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!machines?.peers.length) return;
    let alive = true;
    const check = () =>
      machines.peers.forEach((p) => {
        setReach((r) => (r[p.url] ? r : { ...r, [p.url]: "checking" }));
        void probe(p.url).then((up) => alive && setReach((r) => ({ ...r, [p.url]: up ? "up" : "down" })));
      });
    check();
    const timer = setInterval(check, RECHECK_MS);
    const onShow = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [machines]);

  if (!IS_WEB || !machines?.peers.length) return null;
  return (
    <nav className="machine-switch" aria-label="Machines">
      <span className="machine is-here" aria-current="page">
        <i className="machine-dot is-up" />
        {machines.here}
      </span>
      {machines.peers.map((p) => {
        const r = reach[p.url] ?? "checking";
        const label = r === "down" ? `${p.name} · asleep` : p.name;
        return r === "down" ? (
          <span key={p.url} className="machine is-down" title={`${p.name} isn't answering: asleep, or its Observatory is off.`}>
            <i className="machine-dot is-down" />
            {label}
          </span>
        ) : (
          // A button, not a link: the app opens links in a new tab.
          <button
            key={p.url}
            type="button"
            className="machine"
            title={`Open ${p.name}'s threads`}
            onClick={() => location.assign(`${p.url}/`)}
          >
            <i className={`machine-dot is-${r}`} />
            {label}
          </button>
        );
      })}
    </nav>
  );
}
