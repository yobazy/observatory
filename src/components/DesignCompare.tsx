import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { capture } from "./Markup";
import { flash } from "../nebula/store";
import "./designCompare.css";

// Keep at most two WebKit snapshots in memory. A second capture opens
// the comparison. Dismissing it keeps the baseline for another pass.
export function DesignCompare({ tab, disabled }: { tab: string; disabled?: boolean }) {
  return <Comparison key={tab} tab={tab} disabled={disabled} />;
}

function Comparison({ tab, disabled }: { tab: string; disabled?: boolean }) {
  const [before, setBefore] = useState("");
  const [after, setAfter] = useState("");
  const [busy, setBusy] = useState(false);
  const live = useRef(false);
  const urls = useRef(new Set<string>());
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const shots = urls.current;
    live.current = true;
    return () => {
      live.current = false;
      shots.forEach((url) => URL.revokeObjectURL(url));
      shots.clear();
    };
  }, []);

  useLayoutEffect(() => {
    if (after) dialog.current?.showModal();
  }, [after]);

  function drop(url: string) {
    if (urls.current.delete(url)) URL.revokeObjectURL(url);
  }

  async function take() {
    if (busy) return;
    setBusy(true);
    try {
      const url = await capture(tab);
      if (!live.current) return URL.revokeObjectURL(url);
      urls.current.add(url);
      if (before) setAfter(url);
      else setBefore(url);
    } catch (e) {
      if (live.current) flash(`Couldn't capture this view. ${String(e)}`);
    } finally {
      if (live.current) setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy || disabled}
        onClick={() => void take()}
        title={disabled ? "Switch to Preview to capture a clean screenshot" : before ? "Compare this view with your baseline" : "Save this view in memory for a before and after comparison"}
      >
        {busy ? "Capturing…" : before ? "Compare" : "Set baseline"}
      </button>
      <span style={{visibility: before ? "visible" : "hidden"}}>
        <button type="button" className="btn btn-sm" disabled={busy} title="Discard baseline screenshot"
          onClick={() => { drop(before); setBefore(""); }}>
          Discard baseline
        </button>
      </span>
      {after && createPortal(
        <dialog className="dialog design-comparison" role="dialog" aria-label="Compare screenshots" ref={dialog}
          onKeyDown={e => e.stopPropagation()} onClose={() => { drop(after); setAfter(""); }}>
          <header>
            <h2>Compare screenshots</h2>
            <button type="button" className="btn btn-sm" onClick={() => dialog.current?.close()}>Done</button>
          </header>
          <div>
            <figure><figcaption>Baseline</figcaption><img src={before} alt="Baseline page" /></figure>
            <figure><figcaption>Current</figcaption><img src={after} alt="Current page" /></figure>
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
