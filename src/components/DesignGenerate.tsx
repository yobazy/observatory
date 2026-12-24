import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import type { BrowserTab } from "../nebula/browser";
import type { Transcript } from "../nebula/transcript";
import { recipients } from "../nebula/comments";
import { generationPrompt, parseDirections, type Direction } from "../nebula/designGenerate";
import { enqueue } from "../nebula/queue";
import { useAppState } from "../nebula/store";
import "./designGenerate.css";

interface Props {
  file: BrowserTab;
  target: string;
  apply: (styles: Record<string, string>[]) => Promise<void>;
}

export function DesignGenerate(props: Props) {
  const [selection, select] = useState("");
  return <>
    <button className="btn btn-sm" disabled={!props.target}
      title={props.target ? "Ask a task for three variations" : "Select an element in Edit mode first"}
      onClick={() => select(props.target)}>Generate</button>
    {selection && createPortal(<Generation {...props} selection={selection} close={() => select("")} />, document.body)}
  </>;
}

function Generation({ file, target, selection, apply, close }: Props & { selection: string; close: () => void }) {
  useAppState();
  const agents = recipients(file.from, file.page.designOwner);
  const [to, setTo] = useState(agents[0]?.id ?? "");
  const agent = agents.find(a => a.id === to);
  const [goal, setGoal] = useState("");
  const [busy, working] = useState(false);
  const [request, setRequest] = useState("");
  const [status, report] = useState("");
  const [paste, setPaste] = useState("");
  const [directions, show] = useState<Direction[]>([]);
  const [leaving, confirmLeave] = useState(false);
  const dismiss = () => {
    if (busy) return;
    if (request) confirmLeave(true);
    else close();
  };
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  const changed = selection !== target;

  // Only accept a matching reply from the chosen task, never its prompt.
  const session = agent?.session_id;
  const kind = agent?.kind;
  useEffect(() => {
    if (!request || directions.length || !session || !kind) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + 180000;
    async function poll() {
      const transcript = await invoke<Transcript | null>("thread_transcript",
        { session, kind, from: null, last: 12, talk: true }).catch(() => null);
      if (!live) return;
      const response = transcript?.entries?.slice().reverse().find(e => e.kind === "claude" && e.text.includes(request));
      if (response) {
        try {
          show(parseDirections(response.text, request));
          report("");
          return;
        } catch (err) { report(String(err)); }
      }
      if (Date.now() < deadline) timer = setTimeout(poll, 2000);
      else report("No complete reply found. Paste the agent’s JSON below.");
    }
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [session, kind, request, directions.length]);

  async function generate() {
    if (!agent || busy || changed) return;
    const token = crypto.randomUUID();
    working(true);
    try {
      const sent = await enqueue(agent, generationPrompt(selection, goal.trim(), token), { stay: true });
      setRequest(token);
      report(sent === "sent" ? "Waiting for the task’s reply…" : "Queued. Waiting for the task’s reply…");
    } catch (err) { report(String(err)); }
    finally { working(false); }
  }

  async function accept() {
    if (changed || busy || directions.length !== 3) return;
    working(true);
    try { await apply(directions.map(d => d.styles)); close(); }
    catch (err) { report(String(err)); }
    finally { working(false); }
  }

  return <dialog className="dialog design-generate" ref={dialog} role="dialog" aria-label="Generate variations"
    onClose={close} onCancel={e => { e.preventDefault(); dismiss(); }} onKeyDown={e => e.stopPropagation()}>
    <header><strong>Generate variations</strong>
      <button className="btn btn-sm" disabled={busy} onClick={dismiss}>Close</button>
    </header>
    {leaving && <div role="alert">
      Closing stops checking for this reply. The request remains in the task.
      <button className="btn btn-sm" onClick={close}>Discard and close</button>
      <button className="btn btn-sm" onClick={() => confirmLeave(false)}>Stay</button>
    </div>}
    <code>{selection}</code>
    {changed && <p role="alert">Selection changed. Close and reselect the element.</p>}
    {!request ? <>
      <label>Design goal
        <textarea maxLength={600} value={goal} onChange={e => setGoal(e.target.value)}
          placeholder="Try a quiet editorial look, a bold accent and a softer treatment." />
      </label>
      {agents.length ? <label>Task
        <select value={agent?.id ?? ""} disabled={busy} onChange={e => setTo(e.target.value)}>
          {!agent && <option value="">Choose task</option>}
          {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label> : <p>Start a task in this project to generate variations.</p>}
      <span className="hint">Sends the selector and your goal to the task. Keep this dialog open to collect its reply.</span>
      <button className="btn btn-primary" disabled={!agent || busy || changed} onClick={() => void generate()}>Ask for three variations</button>
    </> : <>
      {directions.length ? <>
        {directions.map(({ label, styles }, i) => <div className="generated-direction" key={i}>
          <strong style={{ color: styles.color, backgroundColor: styles["background-color"] }}>{"ABC"[i]} · {label}</strong>
          <small>{Object.entries(styles).map(([k,v]) => k + " " + v).join(" · ")}</small>
        </div>)}
        <button className="btn btn-primary" disabled={changed || busy} onClick={() => void accept()}>Replace styles on this element in A, B and C</button>
      </> : <details><summary>Paste reply manually</summary>
        <textarea aria-label="Agent JSON" maxLength={12000} value={paste} onChange={e => setPaste(e.target.value)} />
        <button className="btn btn-sm" onClick={() => {
          try { show(parseDirections(paste, request)); report(""); } catch (err) { report(String(err)); }
        }}>Check reply</button>
      </details>}
      <button className="btn btn-sm" disabled={busy} onClick={() => {
        confirmLeave(false); setRequest(""); setPaste(""); show([]); report("");
      }}>New request</button>
    </>}
    {status && <span role="status">{status}</span>}
  </dialog>;
}
