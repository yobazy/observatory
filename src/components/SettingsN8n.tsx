// Settings › n8n (S145): the n8n instance whose pipelines the Pipelines page
// shows. Connect tests the address and key with one call before keeping
// them (src-tauri/src/n8n/ n8n_connect); after that the key is only ever
// "Key saved", to replace or remove, and never comes back to this page. In
// the web build (S148) it connects the serving machine's n8n.
import { useState } from "react";
import { flash, setState } from "../nebula/store";
import { connectN8n, firstInstance, removeN8n, useN8n } from "../nebula/n8nLoad";
import { hostOf } from "../nebula/n8n";
import { Group, More, Setting } from "./SettingsKit";
import { IS_WEB } from "../web/platform";
import "./pipelines.css";

export function SettingsN8n() {
  const n8n = useN8n();
  const inst = firstInstance(n8n);
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The key field is open to replace the saved key. */
  const [replacing, setReplacing] = useState(false);
  const [removing, setRemoving] = useState(false);

  const connect = async (to: string) => {
    if (!to.trim()) return setError("Give n8n's address, as https://pc.example.ts.net.");
    if (!key.trim()) return setError("Give an API key from n8n's Settings › n8n API.");
    setBusy(true);
    setError(null);
    try {
      const got = await connectN8n(to, key);
      setKey("");
      setUrl("");
      setReplacing(false);
      flash(`Connected to ${hostOf(got.baseUrl)}: its workflows are on the Pipelines page.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!inst) return;
    setBusy(true);
    try {
      await removeN8n(inst.id);
      setRemoving(false);
      flash(`Removed ${hostOf(inst.baseUrl)} and its key.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const keyField = (
    <input
      className="setting-input"
      type="password"
      aria-label="n8n API key"
      placeholder="API key"
      value={key}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => setKey(e.target.value)}
    />
  );

  return (
    <Group title="Instance">
      <Setting id="n8n-instance" stack>
        <div className="setting-text">
          <span className="setting-label">n8n instance</span>
          <span className="setting-hint">
            {IS_WEB ? "Its address and an n8n API key. The key stays on the machine this page is on." : "Its address and an n8n API key. The key stays in this Mac's Keychain."}{" "}
            <More>
              Make the key in n8n under Settings › n8n API.{" "}
              {IS_WEB
                ? "It goes once to that machine, which reads n8n and pushes its failures to your phone. It's kept there in a file only you can read, sent only to n8n, and never shown again."
                : "It's sent only to n8n, and never shown again."}
            </More>
          </span>
        </div>
        {!inst ? (
          <form
            className="n8n-form"
            onSubmit={(e) => {
              e.preventDefault();
              void connect(url);
            }}
          >
            <input
              className="setting-input"
              aria-label="n8n's address"
              placeholder="https://pc.example.ts.net"
              value={url}
              spellCheck={false}
              onChange={(e) => setUrl(e.target.value)}
            />
            {keyField}
            <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
              {busy ? "Connecting…" : "Connect"}
            </button>
          </form>
        ) : (
          <>
            <div className="n8n-saved">
              <span className="n8n-url">{inst.baseUrl}</span>
              <span className="n8n-key">Key saved</span>
              <button className="btn btn-sm" disabled={busy} onClick={() => setState({ view: "pipelines" })}>
                Show pipelines
              </button>
              <button
                className="btn btn-sm"
                disabled={busy}
                aria-expanded={replacing}
                onClick={() => {
                  setReplacing((r) => !r);
                  setError(null);
                }}
              >
                Replace key
              </button>
              {removing ? (
                <>
                  <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => void remove()}>
                    Remove n8n and its key
                  </button>
                  <button className="btn btn-sm" onClick={() => setRemoving(false)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button className="btn btn-sm" disabled={busy} onClick={() => setRemoving(true)}>
                  Remove
                </button>
              )}
            </div>
            {replacing && (
              <form
                className="n8n-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void connect(inst.baseUrl);
                }}
              >
                {keyField}
                <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
                  {busy ? "Checking…" : "Save key"}
                </button>
              </form>
            )}
          </>
        )}
        {error && (
          <p className="n8n-error" role="alert">
            {error}
          </p>
        )}
      </Setting>
    </Group>
  );
}
