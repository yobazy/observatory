import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { type BrowserTab, labelOf } from "../nebula/browser";
import { recipients } from "../nebula/comments";
import { designBrief, readDraft, variants } from "../nebula/design";
import { enqueue } from "../nebula/queue";
import { flash, useAppState } from "../nebula/store";
import { DesignCompare } from "./DesignCompare";
import { DesignGenerate } from "./DesignGenerate";
import { DesignCanvas } from "./DesignCanvas";
import { DesignStorage, designScope } from "./DesignStorage";
import { useDesignVerification } from "./DesignVerification";
import { redact } from "../nebula/pickPayload";
import "./design.css";

export function useDesign(file: BrowserTab, commenting: boolean) {
  const tab = labelOf(file);
  const { url, loading } = file.page;
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(1);
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [editing, setEditing] = useState(true);
  const [brief, review] = useState("");
  const [reset, confirmReset] = useState(false);
  const [readyFor, setReadyFor] = useState("");
  const [request, setRequest] = useState(0);
  const active = open && !commenting && !!url;
  const visible = active ? index : 0;
  const edit = active && editing && !!visible;
  const enabled = !!url && !loading;
  const target = JSON.stringify([tab, url, enabled, active, edit, visible, request]);
  const ready = readyFor === target;
  const [selected, select] = useState("");
  const [scope, setScope] = useState("");
  const state = useAppState();
  const [scratch] = useState(() => crypto.randomUUID());
  const project = (file.from && state?.agents?.[file.from]?.worktree_id) || file.from || file.page.designOwner || scratch;
  const verification = useDesignVerification(file, active && ready, visible);
  const sync = (clear = false, action?: Record<string, unknown>) =>
    invoke<string>("browser_design", { tab, on: edit, index: visible, clear, action, expectedUrl: url });
  const reviewId = useRef("");
  async function run(action: Record<string, unknown>) {
    const result = JSON.parse(await sync(false, action));
    if (!result || result.error || (!result.ok && !result.drafts)) throw Error(result?.error || "The page changed. Try again.");
    return result;
  }
  useLayoutEffect(() => {
    let live = true;
    setScope("");
    if (url && open) void designScope(url, project).then(id => { if (live) setScope(id); })
      .catch(() => flash("Local design storage is unavailable."));
    return () => { live = false; };
  }, [url, project, open]);
  useEffect(() => { select(""); }, [url, loading, edit, index]);

  useEffect(() => {
    setCounts({});
    review("");
    confirmReset(false);
    setRequest(0);
  }, [url, loading, open, commenting]);

  // Wait for the page to confirm the switch before enabling capture. A
  // review always asks for a current snapshot, even in preview mode.
  useEffect(() => {
    let live = true;
    setReadyFor("");
    if (!enabled) return;
    void sync().then(raw => {
      if (!live) return;
      if (raw === "null") throw Error("The page changed. Waiting for the new address.");
      setReadyFor(target);
      if (!request || !visible) return;
      const draft = readDraft({ index: visible, changes: JSON.parse(raw) });
      if (!draft?.lines.length) {
        flash(draft ? "There are no changes in this draft." : "Couldn't read the design changes.");
        return;
      }
      reviewId.current = "[Design " + crypto.randomUUID() + "] ";
      review(reviewId.current + designBrief(url, visible, draft.lines));
    }).catch(e => { if (live && active) flash(String(e)); });
    return () => { live = false; };
  }, [tab, url, enabled, active, edit, visible, request]);

  function receive(event: Record<string, unknown>) {
    if (event.type === "design-target" && edit && typeof event.target === "string") {
      const path = event.target.slice(0, 400);
      select(/^[a-zA-Z0-9_#(): >-]+$/.test(path) && redact(path) === path ? path : "");
      return;
    }
    const { index: n, count } = event;
    if (typeof n !== "number" || ![1,2,3].includes(n) || typeof count !== "number" ||
        !Number.isInteger(count) || count < 0 || count > 30) return;
    setCounts(prev => prev[n] === count ? prev : { ...prev, [n]: count });
  }
  function cancel() {
    setRequest(0);
    review("");
    confirmReset(false);
  }
  async function verify() {
    const draft = readDraft({ index, changes: JSON.parse(await sync()) });
    if (!draft || reviewId.current + designBrief(url, index, draft.lines) !== brief) {
      cancel();
      throw new Error("The page changed. Review the draft again.");
    }
  }

  const panel = open && (
    <section hidden={!active} className="design-panel" aria-label="Design drafts" onKeyDown={e => {
      if (e.key === "Escape") {
        e.stopPropagation();
        if (brief || reset) cancel();
        else setOpen(false);
      }
    }}>
      <div className="design-actions">
        <div className="segmented segmented-sm" role="group" aria-label="Variation">
          {variants.map((name, i) =>
            <button key={name} className={index === i ? "is-on" : ""} aria-pressed={index === i}
              onClick={() => { setIndex(i); cancel(); }}>
              {name}{counts[i] ? " •" : ""}
            </button>)}
        </div>
        <button className="btn btn-sm" disabled={!index || !!brief} onClick={() => { cancel(); setEditing(!editing); }}>
          {edit ? "Preview" : "Edit"}
        </button>
        <DesignGenerate key={url} file={file} target={edit && ready && !brief ? selected : ""}
          apply={async styles => { await run({action: "styles", target: selected, styles}); }} />
        <button className="btn btn-sm" disabled={!counts[index] || !!brief || !ready} onClick={() => {
          if (!reset) { confirmReset(true); return; }
          void sync(true).catch(e => flash(String(e)));
          cancel();
        }}>{reset ? "Confirm reset" : "Reset"}</button>
        {reset && <button className="btn btn-sm" onClick={cancel}>Cancel</button>}
        <button className="btn btn-sm btn-primary" disabled={!index || !ready || !!brief}
          onClick={() => { setEditing(false); confirmReset(false); setRequest(n => n + 1); }}>
          Review{counts[index] ? " " + counts[index] : ""}
        </button>
      </div>
      <div className="design-actions design-tools">
        <DesignStorage key={"storage-" + scope} scope={scope} run={run} disabled={!ready || !!brief || !enabled} />
        <DesignCompare key={url} tab={tab} disabled={!ready || edit || !!brief || !enabled} />
        <DesignCanvas key={"canvas-" + scope} scope={scope} tab={tab} label={variants[index]}
          disabled={!ready || edit || !!brief || !enabled} />
      </div>
      {verification.panel}
      {brief && active && enabled ? <DesignReview file={file} brief={brief} close={cancel} verify={verify}
        verification={verification} sent={() => { cancel(); setIndex(0); }} /> :
        <span className="hint design-progress">{index === 0 ? "Original page" : edit ? "Click an element to edit. Switch to Preview for screenshots" : "Previewing draft " + variants[index]} · Save drafts before reload.</span>}
    </section>
  );
  return { panel, receive, open, toggle: () => setOpen(!open) };
}

function DesignReview({ file, brief, close, verify, verification, sent }: { verification: ReturnType<typeof useDesignVerification>; sent: () => void; file: BrowserTab; brief: string; close: () => void; verify: () => Promise<void> }) {
  useAppState();
  const agents = recipients(file.from, file.page.designOwner);
  const [to, setTo] = useState(agents[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const agent = agents.find(a => a.id === to);
  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  async function send() {
    if (!agent || busy) return;
    setBusy(true);
    try {
      // Restore the preview height before capturing the expected design.
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (!live.current) return;
      const prepared = await verification.prepare(brief);
      if (!live.current) return;
      await verify();
      if (!live.current || !recipients(file.from, file.page.designOwner).some(a => a.id === agent.id)) return;
      setSending(true);
      const how = await enqueue(agent, brief, {stay: true});
      if (live.current) verification.track(prepared, agent, how);
      flash(`${how === "sent" ? "Sent to" : "Queued for"} ${agent.name}`);
      if (live.current) sent();
    } catch (error) { flash(String(error)); }
    finally { setSending(false); setBusy(false); }
  }
  if (busy) return <span className="hint design-progress">
    {sending ? "Sending…" : <>Checking preview… <button className="btn btn-sm" onClick={close}>Back</button></>}
  </span>;
  return <>
    <textarea readOnly aria-label="Design brief" value={brief} />
    <div className="design-actions">
      {agents.length ? <label className="comment-to">To
        <select disabled={busy} value={agent?.id ?? ""} onChange={e => setTo(e.target.value)}>
          {!agent && <option value="">Choose task</option>}
          {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label> : <span className="hint">Start a task in this project to send the brief.</span>}
      <button className="btn btn-sm" onClick={close}>Back</button>
      <button className="btn btn-sm btn-primary" disabled={!agent || busy} onClick={() => void send()}>Send to agent</button>
    </div>
  </>;
}
