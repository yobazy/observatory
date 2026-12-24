import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { labelOf, type BrowserTab } from "../nebula/browser";
import { flash, getState, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { checkTurn, difference, type CheckTurn } from "../nebula/designCheck";
import { capture } from "./Markup";
import "./designVerification.css";

interface Shot { image: HTMLImageElement; width: number; height: number }
export interface Prepared { shot: Shot; brief: string; url: string }
interface Pending extends CheckTurn { shot: Shot; agent: string; url: string }
interface Result { current: Shot; diff?: HTMLCanvasElement; description: string }

async function shot(tab: string): Promise<Shot> {
  const src = await capture(tab);
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    return { image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(src);
  }
}

function compare(expected: Shot, current: Shot): Result {
  const { width, height } = expected;
  if (width !== current.width || height !== current.height)
    return { current, description: "Viewport size changed. Compare manually." };
  if (width * height > 12000000)
    return { current, description: "Large capture. Compare manually." };
  const diff = document.createElement("canvas");
  diff.width = width;
  diff.height = height;
  const ctx = diff.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Can't create comparison");
  ctx.drawImage(expected.image, 0, 0);
  const before = ctx.getImageData(0, 0, width, height);
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(current.image, 0, 0);
  const after = ctx.getImageData(0, 0, width, height);
  const changed = difference(before.data, after.data);
  ctx.putImageData(after, 0, 0);
  const description = changed ? changed.toLocaleString() + " pixels differ" : "Visible pixels match";
  return { current, description, diff };
}

export function useDesignVerification(file: BrowserTab, active: boolean, visible: number) {
  const state = useAppState();
  const tab = labelOf(file);
  const { url, loading } = file.page;
  const [pending, setPending] = useState<Pending>();
  const [result, setResult] = useState<Result>();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [manual, setManual] = useState(false);
  const agent = pending && state?.agents[pending.agent];
  const queue = pending && state?.queue[pending.agent]?.find(item => item.id === pending.item);
  const stage = pending ? checkTurn(pending, agent, queue?.text) : "";
  const available = active && !loading && visible === 0 && pending?.url === url;
  const canCapture = available && (manual || stage === "ready");
  const dialog = useRef<HTMLDialogElement>(null);

  async function prepare(brief: string): Promise<Prepared | null> {
    try {
      return { brief, url, shot: await shot(tab) };
    } catch {
      flash("No preview snapshot available. Automatic comparison skipped.");
      return null;
    }
  }

  function reset() {
    setManual(false);
    setOpen(false);
    setResult(undefined);
    setFailed(false);
    setPending(undefined);
  }

  function track(prepared: Prepared | null, agent: Agent, how: "sent" | "queued") {
    reset();
    if (!prepared) return;
    const item = how === "queued" ? getState().queue[agent.id]?.filter(q => q.text === prepared.brief).at(-1)?.id : undefined;
    setPending({ ...prepared, item, agent: agent.id, previous: agent.recent_prompts?.at(-1)?.submitted_at ?? 0 });
  }

  useEffect(() => {
    if (pending && pending.url !== url) reset();
  }, [url, pending]);

  useEffect(() => {
    if (!pending || !canCapture || result || failed) return;
    let live = true;
    // Let WebKit settle after HMR. A navigation or mode change cancels
    // this comparison until Original is visible again.
    const timer = setTimeout(async () => {
      try {
        const current = await shot(tab);
        if (live) setResult(compare(pending.shot, current));
      } catch {
        if (live) setFailed(true);
      }
    }, 1000);
    return () => { live = false; clearTimeout(timer); };
  }, [pending, tab, canCapture, result, failed, file.page.nav]);

  useEffect(() => {
    if (open && result) dialog.current?.showModal();
  }, [open, result]);

  const status = result?.description ?? (failed ? "Snapshot unavailable" : !available ? "Return to Original to check"
    : canCapture ? "Comparing preview…" : stage);
  const panel = <div className="design-verification">
    {pending ? <>
      <span>{status}</span>
      {result && <button className="btn btn-sm" onClick={() => setOpen(true)}>View comparison</button>}
      <button className="btn btn-sm" disabled={!available || (canCapture && !result && !failed)} onClick={() => {
        setResult(undefined); setFailed(false); setManual(true);
      }}>{result || failed ? "Check again" : "Check now"}</button>
      <button className="btn btn-sm" onClick={reset}>Dismiss</button>
      {open && result && createPortal(
        <dialog className="dialog verification-result" role="dialog" ref={dialog} aria-label="Compare implementation"
          onKeyDown={e => e.stopPropagation()} onClose={() => setOpen(false)}>
          <header><strong>{result.description}</strong><button className="btn btn-sm" onClick={() => dialog.current?.close()}>Done</button></header>
          <p>{manual ? "Manual capture." : "Captured after the task finished."} Only visible pixels are compared. Scrolling, animations and live data can affect the result.</p>
          <section>{[
            { name: "Expected design", item: pending.shot.image },
            { name: "Running page", item: result.current.image },
            { name: "Changes in pink", item: result.diff },
          ].map(({ name, item }) => item && <figure key={name}>
            <figcaption>{name}</figcaption>
            <div ref={node => { if (node) node.replaceChildren(item); }} />
          </figure>)}</section>
        </dialog>, document.body)}
    </> : <span className="hint">After sending, keep this tab open to compare the implementation.</span>}
  </div>;
  return { prepare, track, panel };
}
