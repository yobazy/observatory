import { useEffect, useRef, useState } from "react";
import { proposedLook, standard, trialPrompt, type Look } from "../nebula/fluidLook";
import { useTranscript } from "./reader/useTranscript";
import { goToThread } from "../nebula/workspaceStore";
import { getState, useStore } from "../nebula/store";
import { markMoment } from "../nebula/moments";
import type { Agent } from "../nebula/types";
import type { Entry } from "../nebula/transcript";
import {
  compare, currentLook, edit, finish, preview, requestTrial, reviewer, undo, useComparing,
  useDraft, useEditing, useLook, usePrior, useRequest,
} from "./fluidDesign";
import "./fluidDesign.css";

export { currentLook, requestTrial, useLook } from "./fluidDesign";

function Suggestion({ entries, id, agent }: { entries: Entry[]; id: string; agent: Agent }) {
  const match = entries.slice(-32).reverse().find((e) =>
    e.kind === "claude" && (e.text.includes("Fluid trial " + id) || e.text.includes("Fluid change " + id)));
  const suggestion = match && proposedLook(match.text, id);
  return (
    <div className="fs-actions fs-trial" role="status">
      {suggestion ? (
        <button className="fs-primary" onClick={() => {
          preview(suggestion);
          requestTrial("", "");
        }}>Try suggested layout</button>
      ) : (
        <span>{match ? "No live preview · Read the reply" : "Waiting for a design"}</span>
      )}
      <button onClick={() => goToThread(agent.id)}>{agent.name}</button>
      <button onClick={() => requestTrial("", "")}>Dismiss</button>
    </div>
  );
}
function FromGuest({ agent, id }: { agent: Agent; id: string }) {
  const t = useTranscript(agent);
  return <Suggestion entries={t?.entries ?? []} id={id} agent={agent} />;
}
function Watch({ agent, ticket, until }: { agent: Agent; ticket: string; until: number }) {
  const [expired, expire] = useState(Date.now() >= until);
  useEffect(() => {
    const timer = window.setTimeout(() => expire(true), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  if (expired)
    return (
      <div className="fs-actions fs-trial">
        <button onClick={() => goToThread(agent.id)}>Check feedback in {agent.name}</button>
        <button onClick={() => requestTrial("", "")}>Dismiss</button>
      </div>
    );
  return <FromGuest agent={agent} id={ticket} />;
}
function Pending({ agent, entries }: { agent?: Agent; entries?: Entry[] }) {
  const pending = useRequest();
  const other = useStore((s) => (pending ? s.agents[pending.target] : null));
  const visible = useStore((s) => s.view === "sessions");
  if (!pending) return null;
  if (agent?.id === pending.target) return <Suggestion entries={entries ?? []} id={pending.ticket} agent={agent} />;
  if (agent && !visible) return null;
  return other && !other.archived ? (
    <Watch key={pending.ticket} agent={other} ticket={pending.ticket} until={pending.until} />
  ) : (
    <button onClick={() => requestTrial("", "")}>Dismiss unavailable thread</button>
  );
}

function Refine({ agent }: { agent: Agent }) {
  const [note, set] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const sending = useRef(false);
  async function send() {
    if (!note.trim() || sending.current) return;
    sending.current = true;
    wait(true);
    try {
      const { enqueue } = await import("../nebula/queue");
      const now = getState().agents[agent.id];
      if (!now || now.archived || !now.session_id || now.session_id !== agent.session_id) throw new Error("Choose a feedback thread again.");
      const ticket = crypto.randomUUID();
      await enqueue(now, trialPrompt("", note.trim(), false, false, ticket, currentLook()), { stay: true });
      requestTrial(agent.id, ticket);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      sending.current = false;
      wait(false);
    }
  }
  return <form className="fs-refine" onSubmit={(e) => { e.preventDefault(); void send(); }}>
    <input aria-label="Refine this design" placeholder="What would you change next?" value={note}
      onChange={(e) => set(e.target.value)} disabled={busy} />
    <button disabled={busy || !note.trim()}>{busy ? "Sending…" : "Send to " + agent.name}</button>
    {error && <span role="alert">{error}</span>}
  </form>;
}

export function Trial({ agent, entries }: { agent?: Agent; entries?: Entry[] }) {
  const draft = useDraft();
  const before = useComparing();
  const pending = useRequest();
  const id = draft ? reviewer() : "";
  const reviewing = useStore((s) => s.agents[id]);
  const editing = useEditing();
  if (!pending && !draft && (agent || !editing)) return null;
  return <div className="fs-design" aria-label="Live design" role="region">
    {!agent && editing && <HomeTune />}
    {draft && <div className="fs-actions fs-trial">
      <strong>{before ? "Original" : "Preview"}</strong>
      <button onClick={compare}>{before ? "Show preview" : "Compare"}</button>
      {!before && <button className="fs-primary" onClick={() => finish(true)}>Keep</button>}
      <button onClick={() => finish(false)}>Revert</button>
      {!pending && !before && <button onClick={() => void markMoment(true)}>Mark & refine</button>}
    </div>}
    {pending ? <Pending agent={agent} entries={entries} /> :
      draft && !before && reviewing && !reviewing.archived && <Refine key={reviewing.id} agent={reviewing} />}
  </div>;
}

export function DesignButton() {
  const editing = useEditing();
  return <button type="button" className="fs-design-toggle" aria-pressed={editing} onClick={() => edit(!editing)}>Live design</button>;
}

function HomeTune() {
  const l = useLook();
  const prior = usePrior();
  const draft = useDraft();
  const change = (part: Partial<Look>) => preview({ ...l, ...part });
  return <div className="fs-actions fs-trial">
    <button className="fs-primary" onClick={() => { change({ header: "quiet", motion: "flow" }); edit(false); }}>Try quieter Home & fluid opening</button>
    <button aria-pressed={l.header === "quiet"} onClick={() => change({ header: l.header === "full" ? "quiet" : "full" })}>Quiet header</button>
    <button aria-pressed={l.motion === "flow"} onClick={() => change({ motion: l.motion === "flow" ? "standard" : "flow" })}>Flow into threads</button>
    <button aria-pressed={l.focus === "one"} onClick={() => change({ focus: l.focus === "all" ? "one" : "all" })}>One at a time</button>
    <label>Artwork <input type="range" min="55" max="100" value={l.art} onChange={(e) => change({ art: +e.target.value })} /></label>
    {!draft && <button onClick={() => void markMoment(true)}>Mark moment</button>}
    {prior && !draft && <button onClick={undo}>Undo layout</button>}
  </div>;
}
export function Tune() {
  const l = useLook();
  const prior = usePrior();
  const draft = useDraft();
  const change = (part: Partial<Look>) => preview({ ...l, ...part });
  return (
    <div className="fs-actions fs-tune" role="group" aria-label="Adjust Fluid layout">
      <button onClick={() => change({ side: l.side === "left" ? "right" : "left" })}>Swap sides</button>
      <button disabled={l.work <= 36} onClick={() => change({ work: Math.max(36, l.work - 5) })}>
        Wider chat
      </button>
      <button disabled={l.work >= 68} onClick={() => change({ work: Math.min(68, l.work + 5) })}>
        Wider work
      </button>
      <button disabled={l.text <= 13} onClick={() => change({ text: l.text - 1 })}>
        A−
      </button>
      <button disabled={l.text >= 24} onClick={() => change({ text: l.text + 1 })}>
        A+
      </button>
      <button onClick={() => change({ shelf: l.shelf === "roomy" ? "compact" : "roomy" })}>
        {l.shelf === "roomy" ? "Smaller shelf" : "Larger shelf"}
      </button>
      <button disabled={!prior && !draft} onClick={undo}>
        Undo layout
      </button>
      <button onClick={() => preview(standard)}>Reset</button>
    </div>
  );
}
