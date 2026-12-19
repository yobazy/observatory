// Settings › Machines › Pair with a machine (S76): the address and the code
// `observatory pair` shows on another machine, or the `observatory://pair`
// link it prints pasted into either field (fleet/pairing.ts). Pairing trades
// the code for a token of this Mac's own (machine_pair.rs, kept out of the
// prefs), and the machine joins Settings › Machines' list, or its entry
// there is marked paired. Its socket offers the token from then on (hubs.ts).
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { flash, useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { machineList, peersText, withPaired, type Peer } from "../nebula/machines";
import { pairInput } from "../nebula/machinePair";
import { retryHub } from "../nebula/hubs";
import { More, Setting } from "./SettingsKit";
import "./pairMachine.css";

/** Ask the machine to forget this Mac (when it's paired and reached), and
 *  forget its token here. */
export function forgetPairing(p: Peer) {
  void invoke("forget_machine", { url: p.url, device: p.device ?? null }).catch(() => undefined);
}

export function PairMachine({ here }: { here?: string }) {
  const { prefs } = useAppState();
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pair = async () => {
    const input = pairInput(address, code);
    if ("error" in input) return setError(input.error);
    setBusy(true);
    setError(null);
    try {
      const got = await invoke<{ name: string; device: string }>("pair_machine", { url: input.url, code: input.code });
      const list = withPaired(machineList(prefs), input.url, got, here);
      const peer = list.find((p) => p.url.toLowerCase() === input.url.toLowerCase());
      await savePrefs({ ...prefs, machineList: list, machines: peersText(list) });
      if (peer) retryHub(peer.name);
      setAddress("");
      setCode("");
      flash(`Paired with ${peer?.name ?? got.name}: its projects and threads join this list.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Setting id="pair-machine" stack>
      <div className="setting-text">
        <span className="setting-label">Pair with a machine</span>
        <span className="setting-hint">
          Run <code>observatory pair</code> on it, then give its address and code here, or paste the link it prints.{" "}
          <More>
            This Mac
            gets a key of its own there, which that machine can revoke. A development build of the app reaches a machine only this way.
          </More>
        </span>
      </div>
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
