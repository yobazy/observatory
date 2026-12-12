// Settings › Machines › Other machines (S76): the machines this Mac is
// paired with, whose projects and threads the sidebar shows beside its own,
// how each is reached, and pairing one more with the code (or the link)
// `observatory pair` gives there. S47's machine switch addresses follow;
// each not paired yet is offered as "Not paired · Pair" with its address
// filled in. "This Mac", above it, lets a phone connect to this Mac (S74).
import { useState } from "react";
import { savePrefs } from "../nebula/theme";
import { flash, useAppState } from "../nebula/store";
import { badPeers, parsePeers } from "../nebula/machines";
import { pairInput, unpairedPeers } from "../nebula/fleet/pairing";
import { pairedTwice, type RemoteMachine } from "../nebula/fleet/remote";
import { pairMachine, recheckMachine, removeMachine, useRemoteMachines } from "../nebula/fleet/useFleet";
import { Group, Setting, TextSetting } from "./SettingsKit";
import { ThisMacGroup } from "./SettingsThisMac";
import { IS_WEB } from "../web/platform";
import "./fleet.css";

function stateOf(m: RemoteMachine): { text: string; tone: "up" | "down" | "checking" | "bad" } {
  const name = m.machine.name;
  if (m.status === "up" && m.online) {
    const w = m.live.world;
    const threads = Object.values(w.agents).filter((a) => !a.archived).length;
    const projects = Object.keys(w.projects).length;
    return { text: `Connected · ${projects} ${projects === 1 ? "project" : "projects"}, ${threads} ${threads === 1 ? "thread" : "threads"}`, tone: "up" };
  }
  if (m.status === "up") return { text: m.reason || `nebula isn't answering on ${name}`, tone: "down" };
  if (m.status === "hello" || m.status === "connecting") return { text: "Connecting…", tone: "checking" };
  if (m.status === "down" || m.status === "unreached") return { text: `Can't reach ${name} · Retrying`, tone: "down" };
  return { text: m.reason, tone: "bad" };
}

function PairedRow({ m, twice, onPairAgain }: { m: RemoteMachine; twice: string | null; onPairAgain: (url: string) => void }) {
  const [removing, setRemoving] = useState(false);
  const s = stateOf(m);
  const again = m.status === "revoked" || m.status === "unpaired";
  return (
    <li className="paired-row" data-machine={m.machine.name}>
      <i className={`machine-dot is-${s.tone === "bad" ? "down" : s.tone}`} aria-hidden />
      <span className="paired-name">{m.machine.name}</span>
      <span className="paired-url">{m.machine.url}</span>
      <span className={`paired-state is-${s.tone}`} title={m.reason || undefined}>
        {s.text}
      </span>
      <span className="paired-actions">
        {again ? (
          <button type="button" className="btn btn-sm" onClick={() => onPairAgain(m.machine.url)}>
            Pair again
          </button>
        ) : (
          s.tone !== "up" && (
            <button type="button" className="btn btn-sm" onClick={() => recheckMachine(m.machine.id)}>
              Try now
            </button>
          )
        )}
        <button
          type="button"
          className="btn btn-sm"
          disabled={removing}
          title={`Unpair: ${m.machine.name} is asked to forget this Mac, and its threads leave the sidebar.`}
          onClick={() => {
            setRemoving(true);
            void removeMachine(m.machine.id).finally(() => setRemoving(false));
          }}
        >
          Remove
        </button>
      </span>
      {twice && <span className="paired-warn">Paired twice: this and the one at {twice} are the same machine. Remove one.</span>}
    </li>
  );
}

/** The paired machines, S47's not paired yet, and the Pair form. */
function PairedMachines() {
  const { prefs } = useAppState();
  const machines = useRemoteMachines();
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const twice = pairedTwice(machines);
  const offered = unpairedPeers(parsePeers(prefs.machines), prefs.pairedMachines ?? []);
  const otherOf = (m: RemoteMachine) =>
    machines.find((o) => o.machine.id !== m.machine.id && o.helloName?.toLowerCase() === m.helloName?.toLowerCase())?.machine.url ?? null;
  const pairAgain = (url: string) => {
    setAddress(url);
    setCode("");
    setError(null);
    document.getElementById("pair-code")?.focus();
  };
  const pair = async () => {
    const input = pairInput(address, code);
    if ("error" in input) return setError(input.error);
    setBusy(true);
    setError(null);
    try {
      const m = await pairMachine(input.url, input.code);
      setAddress("");
      setCode("");
      flash(`Paired with ${m.name}: its projects and threads show in the sidebar.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Setting id="paired-machines" stack>
      <div className="setting-text">
        <span className="setting-label">Paired machines</span>
        <span className="setting-hint">
          Their projects and threads show in the sidebar beside this Mac&apos;s, by project: a project on both lists both machines&apos; threads. A
          thread on another machine opens in that machine&apos;s window. To pair one, run <code>observatory pair</code> on it and give its address and
          code, or paste the link it prints.
        </span>
      </div>
      {(machines.length > 0 || offered.length > 0) && (
        <ul className="paired-list">
          {machines.map((m) => (
            <PairedRow key={m.machine.id} m={m} twice={twice.has(m.machine.id) ? otherOf(m) : null} onPairAgain={pairAgain} />
          ))}
          {offered.map((p) => (
            <li key={p.url} className="paired-row is-offered">
              <i className="machine-dot" aria-hidden />
              <span className="paired-name">{p.name}</span>
              <span className="paired-url">{p.url}</span>
              <span className="paired-state">Not paired</span>
              <span className="paired-actions">
                <button type="button" className="btn btn-sm" onClick={() => pairAgain(p.url)}>
                  Pair
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form
        className="pair-form"
        onSubmit={(e) => {
          e.preventDefault();
          void pair();
        }}
      >
        <input
          className="setting-input"
          aria-label="Address, or the pairing link"
          placeholder="pc.example.ts.net:7443, or observatory://pair?…"
          value={address}
          spellCheck={false}
          onChange={(e) => setAddress(e.target.value)}
        />
        <input
          id="pair-code"
          className="setting-input pair-code"
          aria-label="Pairing code"
          placeholder="Code"
          value={code}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setCode(e.target.value)}
        />
        <button type="submit" className="btn btn-sm" disabled={busy || !address.trim()}>
          {busy ? "Pairing…" : "Pair"}
        </button>
      </form>
      {error && <p className="pair-error">{error}</p>}
    </Setting>
  );
}

/** The machine switch under the thread list (machines.tsx): the other
 *  machines whose Observatory pages it offers. */
function MachinesSetting() {
  const { prefs } = useAppState();
  const bad = badPeers(prefs.machines);
  return (
    <Setting id="machines">
      <div className="setting-text">
        <label className="setting-label" htmlFor="set-machines">
          Machines to switch to
        </label>
        <span className="setting-hint">
          Each one running <code>observatory serve</code>, as name=address, comma between them. They show as chips under the thread list beside This
          Mac, and a click opens that machine&apos;s threads in their own window.
          {bad.length > 0 && ` Not understood: ${bad.join(", ")}. Write it as pc=https://pc.example.ts.net:7443.`}
        </span>
      </div>
      <TextSetting
        id="set-machines"
        value={prefs.machines ?? ""}
        placeholder="pc=https://pc.example.ts.net:7443"
        onCommit={(v) => void savePrefs({ ...prefs, machines: v || undefined })}
      />
    </Setting>
  );
}

export function MachinesPane() {
  return (
    <>
      {/* The web build is served by the machine it shows: nothing to switch on. */}
      {!IS_WEB && <ThisMacGroup />}
      <Group title="Other machines">
        <PairedMachines />
        <MachinesSetting />
      </Group>
    </>
  );
}
