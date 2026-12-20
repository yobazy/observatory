// Settings › Machines › This Mac (S74), as Orca's Settings › Mobile: "Let
// my phone connect" runs Observatory's server for the iPhone app on this
// Mac, handed to launchd so it keeps running after the app quits, and puts
// it on the tailnet with `tailscale serve` (never Funnel). Then a QR code
// to pair a phone, the paired devices with Revoke, and where the phone's
// updates come from. Rust does the work (phone_serve/); the words are in
// src/nebula/phoneServe.ts.
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { busyText, canPair, serveLine, serveNotes, updatesLine, UPDATES_README, type PairedDevice, type ServeStatus } from "../nebula/phoneServe";
import { Group, More, Setting, Switch } from "./SettingsKit";
import { PairPhone } from "./PhonePair";
import { PairedDevices } from "./PhoneDevices";
import "./thisMac.css";

/** How often the status is read while the pane is open. */
const POLL_MS = 5000;

function useServeStatus() {
  const [status, setStatus] = useState<ServeStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<ServeStatus>("phone_serve_status"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void refresh();
    const t = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(t);
  }, [refresh]);
  return { status, setStatus, error, setError, refresh };
}

function openReadme() {
  void import("@tauri-apps/plugin-opener").then(({ openUrl }) => openUrl(UPDATES_README)).catch(() => {});
}

export function ThisMacGroup() {
  const { status, setStatus, error, setError, refresh } = useServeStatus();
  const [busy, setBusy] = useState<"on" | "off" | null>(null);
  const [devices, setDevices] = useState<PairedDevice[] | null>(null);
  const flip = async (on: boolean) => {
    setBusy(on ? "on" : "off");
    setError(null);
    try {
      setStatus(await invoke<ServeStatus>("phone_serve_set", { on }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      void refresh();
    } finally {
      setBusy(null);
    }
  };
  const line = status ? serveLine(status) : { tone: "checking" as const, text: "Looking…" };
  const shown = busy ? { tone: "checking" as const, text: busyText(busy === "on") } : line;
  const on = busy ? busy === "on" : (status?.on ?? false);
  return (
    <Group title="This Mac">
      <Setting id="phone-serve" stack>
        <div className="this-mac-head">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-phone-serve">
              Let my phone connect
            </label>
            <span className="setting-hint">
              Runs the iPhone app&apos;s server on this Mac, on your tailnet only.{" "}
              <More>
                It uses <code>tailscale serve</code> at :
                {status?.httpsPort ?? 7443}, never Funnel. It keeps running after you quit the app, and starts again at login, until you turn it off here.
              </More>
            </span>
          </div>
          <Switch id="set-phone-serve" on={on} onChange={(v) => !busy && void flip(v)} />
        </div>
        <p className={`this-mac-state is-${shown.tone}`} role="status">
          <i className={`machine-dot is-${shown.tone === "up" ? "up" : shown.tone === "checking" ? "checking" : "down"}`} aria-hidden />
          {shown.text}
        </p>
        {status &&
          !busy &&
          serveNotes(status).map((n) => (
            <p key={n.text} className={`this-mac-note is-${n.tone}`}>
              {n.text}
            </p>
          ))}
        {error && <p className="pair-error">{error}</p>}
      </Setting>
      {status && canPair(status) && !busy && (
        <>
          <PairPhone host={status.reachable ?? ""} devices={devices} />
          <PairedDevices onList={setDevices} />
        </>
      )}
      <Setting id="phone-updates">
        <div className="setting-text">
          <span className="setting-label">App updates</span>
          <span className="setting-hint">
            {status ? updatesLine(status) : "…"}{" "}
            <button type="button" className="link-button" onClick={openReadme}>
              How updates work
            </button>
          </span>
        </div>
      </Setting>
    </Group>
  );
}
