// "Paired devices" in Settings › Machines › This Mac (S74), as Orca's
// MobilePairedDevicesSection: the phones this Mac's server let in
// (`GET /pair/devices`, S55), when each paired and was last seen, and
// Revoke, asked twice, which stops its token and closes its connections
// (`DELETE /pair/devices/<id>`).
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { deviceLine, sortDevices, type PairedDevice } from "../nebula/phoneServe";
import { flash } from "../nebula/store";
import { Setting } from "./SettingsKit";

/** Read again this often, so a phone that just paired shows up. */
const POLL_MS = 4000;

export function PairedDevices({ onList }: { onList?: (list: PairedDevice[]) => void }) {
  const [devices, setDevices] = useState<PairedDevice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    try {
      const list = sortDevices(await invoke<PairedDevice[]>("phone_devices"));
      setDevices(list);
      onList?.(list);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setNow(Date.now());
  }, [onList]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(t);
  }, [load]);
  const revoke = async (d: PairedDevice) => {
    setAsking(null);
    try {
      await invoke("phone_revoke", { id: d.id });
      flash(`Revoked ${d.name}: it can't reach this Mac until it pairs again.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    void load();
  };
  return (
    <Setting id="paired-devices" stack>
      <div className="setting-text">
        <span className="setting-label">Paired devices</span>
        <span className="setting-hint">Phones that can reach this Mac. Revoke one you&apos;ve lost or replaced.</span>
      </div>
      {devices && devices.length === 0 && <p className="this-mac-note is-info">None yet.</p>}
      {devices && devices.length > 0 && (
        <ul className="paired-list">
          {devices.map((d) => (
            <li key={d.id} className="paired-row device-row" data-device={d.id}>
              <span className="paired-name">{d.name}</span>
              <span className="paired-state">{deviceLine(d, now)}</span>
              <span className="paired-actions">
                {asking === d.id ? (
                  <>
                    <span className="device-ask">Revoke {d.name}?</span>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => void revoke(d)}>
                      Revoke
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setAsking(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-sm" onClick={() => setAsking(d.id)}>
                    Revoke…
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="pair-error">{error}</p>}
    </Setting>
  );
}
