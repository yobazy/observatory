import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import "./DevBuild.css";

interface Status {
  import_result: string | null;
  installed: string | null;
  waiting: string | null;
  failed: string | null;
  automatic: boolean | null;
  log: string;
}

export function DevBuild() {
  const [status, setStatus] = useState<Status | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function importState() {
    setBusy(true);
    setError("");
    try {
      await invoke("import_and_restart");
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }

  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in globalThis)) return;
    let done = false;
    let timer: number;
    async function refresh() {
      try {
        const next = await invoke<Status | null>("dev_build_status");
        if (done || !next) return;
        setStatus(next);
        setStale(false);
      } catch {
        if (done) return;
        setStale(true);
      }
      timer = window.setTimeout(refresh, 30000);
    }
    void refresh();
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
  }, []);

  if (!status) return null;
  const { installed, waiting, failed, automatic, log } = status;
  const summary = stale ? "Refresh failed" : waiting ? "Update ready" :
    failed ? "Build failed" : automatic === false ? "Auto-build off" : installed;
  return (
    <details className="dev-build">
      <summary>Dev <span aria-live="polite">{summary}</span></summary>
      {stale && <p>Showing the last known status.</p>}
      <p>Installed <code>{installed ?? "Unknown"}</code></p>
      {waiting && <p>Build <code>{waiting}</code> is ready. {automatic
        ? "Quit Observatory Dev. Allow up to 10 minutes for the next automatic check before reopening."
        : "Automatic installation requires the updater to be running."}</p>}
      {failed && <p>Build <code>{failed}</code> failed.</p>}
      <p>Automatic builds {automatic === null ? "unknown" : automatic ? "on" : "off"}</p>
      {automatic && <p>Checks main every 10 minutes while plugged in.</p>}
      {confirm ? (
        <>
          <p>Quit regular Observatory first. Dev will back up its current data, replace it with Observatory’s settings, paired phones and window state, then reopen.</p>
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={importState}>
            {busy ? "Restarting…" : "Import & Restart"}
          </button>{" "}
          <button className="btn btn-sm" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
          {error && <p role="alert">{error}</p>}
        </>
      ) : (
        <>
          <button className="btn btn-sm" onClick={() => { setError(""); setConfirm(true); }}>Import from Observatory…</button>
          {status.import_result && <p>Last import · {status.import_result}</p>}
        </>
      )}
      {log && <details><summary>Recent build log</summary><pre>{log}</pre></details>}
    </details>
  );
}
