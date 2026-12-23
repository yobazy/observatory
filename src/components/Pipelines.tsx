// The Pipelines page (S145): an n8n instance's workflows, on or off, each
// with its latest runs, and where a failed one stopped. It only watches:
// a run opens in n8n's own editor, where workflows are changed. Read by the
// app's Rust side (src-tauri/src/n8n/), every 15 s while this is open.
import { useEffect, useRef, useState } from "react";
import { openSettings, setState, useAppState } from "../nebula/store";
import { firstInstance, refreshN8n, useN8n, useN8nWatch } from "../nebula/n8nLoad";
import { healthLine, hostOf } from "../nebula/n8n";
import { failingFirst, failureOf, inOrder } from "../nebula/pipelineFailures";
import { openOutside } from "../nebula/links";
import { clock24 } from "../nebula/quietStrip";
import { Empty } from "./Marks";
import { useKept } from "./useKept";
import { useOverlayKeys } from "./Overlay";
import { RailButton } from "./RailButton";
import { PipelineRow } from "./PipelineRow";
import { RefreshButton } from "./RefreshButton";
import "./pipelines.css";

const H24 = clock24();
/** How long Refresh waits for a read before it can be pressed again. */
const READ_MS = 20_000;

/** Now, moved on every few seconds, for "checked 30 s ago". */
function useNow(every = 5_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

const toSettings = () => openSettings({ tab: "n8n", row: "n8n-instance" });

export function PipelinesView() {
  const title = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(title);
  useN8nWatch();
  const n8n = useN8n();
  const now = useNow();
  const inst = firstInstance(n8n);
  const snap = inst ? (n8n.snapshots[inst.id] ?? null) : null;
  // Kept while the app runs: coming back finds them open.
  const [open, setOpen] = useKept<Set<string>>("pipelines.open", new Set());
  const workflows = snap?.workflows ?? [];
  // Failing as the Inbox counts it: the last finished run failed, even while a
  // new one is under way.
  const bad = workflows.filter((w) => failureOf(w));
  // Those first, since they're what wants you: as it opens, and on Refresh.
  // The reads in between don't move a row under the pointer.
  const [order, setOrder] = useState<string[] | null>(null);
  const [resortFrom, setResortFrom] = useState<typeof snap>(null);
  const read = resortFrom !== null && snap !== resortFrom;
  if (snap?.readAt != null && (!order || read)) setOrder(failingFirst(workflows));
  if (read) setResortFrom(null);
  // Until the read it asked for is in; not for ever, should none come.
  const reading = resortFrom !== null;
  useEffect(() => {
    if (!reading) return;
    const t = setTimeout(() => setResortFrom(null), READ_MS);
    return () => clearTimeout(t);
  }, [reading]);
  const refused = snap?.health === "bad_key" ? `${hostOf(snap.baseUrl)} refused the key, so nothing can be run or switched until you replace it.` : null;
  const rows = inOrder(workflows, order ?? []);
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const tone = !snap ? "" : snap.health === "ok" ? "is-ok" : snap.health === "stale" ? "is-warn" : "is-bad";

  return (
    <section className="usage pipelines" aria-labelledby="pipelines-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="pipelines-title" ref={title} tabIndex={-1} title="Your n8n workflows and their latest runs. Change them in n8n's editor.">
            Pipelines
          </h1>
          <p className="usage-sub">
            {inst ? (
              <>
                {bad.length > 0 && <span className="pipe-health is-bad">{bad.length} failing · </span>}
                {snap?.readAt != null && `${workflows.length} ${workflows.length === 1 ? "workflow" : "workflows"} · `}
                <span className={`pipe-health ${tone}`} role="status">
                  {healthLine(snap, now, H24)}
                </span>
              </>
            ) : (
              "n8n's workflows and their runs"
            )}
          </p>
        </div>
        <div className="usage-controls">
          {inst && snap?.health === "bad_key" && (
            <button className="btn btn-sm btn-primary" onClick={toSettings} title="Settings › n8n, to give it a new key">
              Replace key
            </button>
          )}
          {inst && (
            <>
              <button className="btn btn-sm" onClick={() => openOutside(inst.baseUrl)} title={`Open ${hostOf(inst.baseUrl)} in the browser`}>
                Open n8n
              </button>
              <RefreshButton
                busy={reading}
                says="Reading…"
                onClick={() => {
                  setResortFrom(snap);
                  void refreshN8n(inst.id);
                }}
                title="Read the workflows again now"
              />
            </>
          )}
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>

      <div className="usage-body">
        {n8n.instances && !inst && (
          <Empty icon="pipeline" line="Connect n8n to see your pipelines here." action={{ label: "Connect n8n", run: toSettings }} />
        )}
        {inst && !snap && <p className="usage-note">Reading {hostOf(inst.baseUrl)}…</p>}
        {snap && snap.readAt == null && snap.health !== "ok" && (
          <p className="usage-empty" role="alert">
            {snap.health === "bad_key"
              ? "n8n refused the key, so nothing can be read. Make a new one in n8n and replace it in Settings."
              : `Nothing read from ${hostOf(snap.baseUrl)} yet: it isn't answering.`}
          </p>
        )}
        {snap?.readAt != null && !workflows.length && (
          <Empty icon="pipeline" line="No workflows in n8n yet. Make one in its editor." action={{ label: "Open n8n", run: () => openOutside(snap.baseUrl) }} />
        )}
        {workflows.length > 0 && refused && (
          <p className="pipe-refused" role="alert">
            {refused} What&apos;s here is from the last read.
          </p>
        )}
        {workflows.length > 0 && snap && (
          <ul className="pipe-list" aria-label="Workflows">
            {rows.map((w) => (
              <PipelineRow key={w.id} base={snap.baseUrl} w={w} open={open.has(w.id)} onToggle={() => toggle(w.id)} now={now} h24={H24} refused={refused} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Pipelines on the app rail, next to Automations: in the web build only
 *  once its serve has n8n (S148). */
export function PipelinesRailButton() {
  const on = useAppState().view === "pipelines";
  if (!useN8n().available) return null;
  return (
    <RailButton label="Pipelines" detail="Your n8n workflows and their latest runs" on={on} onClick={() => setState({ view: on ? "sessions" : "pipelines" })}>
      <PipelinesGlyph />
    </RailButton>
  );
}

export function PipelinesGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path
        d="M1.75 6.25h3v3.5h-3zM6.5 6.25h3v3.5h-3zM11.25 6.25h3v3.5h-3zM4.75 8h1.75M9.5 8h1.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
