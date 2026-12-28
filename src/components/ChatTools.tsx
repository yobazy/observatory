// The chat draft stays in the composer. Only an explicit review runs the
// router, and only Dispatch adds these items to the shared to-do list.
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { listSuggestion, makeItems, parseList, type DispatchItem } from "../nebula/dispatch";
import { useBatches } from "../nebula/batch";
import { batchSummary, dispatchedLine } from "../nebula/board";
import { useWaits } from "../nebula/launchRoom";
import { stripHidden } from "../nebula/hiddenChars";
import { remaining } from "../nebula/dispatchPolicy";
import { useLimits, refreshLimits } from "../nebula/limitsLoad";
import { gb } from "../nebula/machineLoad";
import { loadOf, useLoads } from "../nebula/machineLoadWatch";
import { OWN_THREAD } from "../nebula/ownThread";
import { useAppState, setState } from "../nebula/store";
import { IS_WEB } from "../web/platform";
import { chatIntent, planDraft } from "../nebula/chatPlan";
import { PointAt } from "./PointAt";
import { ChatQueue } from "./ChatQueue";
import { ChatMemory } from "./ChatMemory";
import { ChatNeeds } from "./ChatNeeds";
import { QuickButton } from "./QuickMenu";
import { RouteReview } from "./RouteReview";
import { Scrim } from "./Scrim";
import { useTopEscape } from "./useTopEscape";
import "./chatTools.css";

const DISCOVERED = "observatory.chatTools.used";
const available = !OWN_THREAD && !IS_WEB;
let familiar = false;
try { familiar = !!localStorage.getItem(DISCOVERED); } catch { /* window only */ }

/** A quiet example until the first use. Never rotate it while someone's typing. */
export function chatHint(normal: string) {
  return available && !familiar ? normal + " · Paste a list to plan it or type “find…”" : normal;
}

function Capacity() {
  const state = useAppState();
  const { report, busy } = useLimits();
  const machines = [null, ...Object.keys(state.hubs)];
  useLoads(machines);
  return (
    <section className="ct-capacity" aria-label="Available capacity">
      <div className="ct-row">
        <strong>Capacity</strong>
        <button type="button" className="link-btn" disabled={busy} onClick={() => void refreshLimits()}>{busy ? "Checking…" : "Refresh limits"}</button>
      </div>
      <div className="ct-plans">
        {(["claude", "codex"] as const).map(kind => {
          const room = remaining(report, kind, Date.now());
          return <div key={kind} title={room?.label}>
            <div className="ct-row">
              <span>{kind === "claude" ? "Claude" : "Codex"}</span>
              <span>{room ? (room.left > 0 && room.left < 1 ? "<1" : Math.floor(room.left)) + "% left" : "No reading"}</span>
            </div>
            {room && <progress aria-label={kind + " remaining"} max={100} value={room.left} />}
          </div>;
        })}
      </div>
      {machines.map(machine => {
        const load = machine && state.hubs[machine]?.state !== "connected" ? null : loadOf(machine);
        return <div className="ct-row" key={machine ?? ""}>
          <span>{machine ?? (state.prefs.machineName || "This machine")}</span>
          <span>{load ? [
            load.memory && gb(load.memory.available) + " RAM free",
            load.cpu && Math.round(load.cpu.used * 100) + "% CPU",
            load.gpu_free != null && gb(load.gpu_free) + " GPU free",
          ].filter(Boolean).join(" · ") || "No reading" : load === null ? "Unavailable" : "Checking…"}</span>
        </div>;
      })}
    </section>
  );
}

/** Only the batch just confirmed here, without taking the user out of chat. */
function PlanStatus({ id, hide }: { id: string; hide: () => void }) {
  const batch = useBatches().find(b => b.id === id && !b.dismissed);
  const { agents, queue } = useAppState();
  const waits = useWaits();
  if (!batch) return null;
  const ids = new Set(batch.tasks.map(t => t.id));
  const summary = batchSummary(batch.tasks, agents, key => queue[key]?.length ?? 0);
  const line = dispatchedLine(summary, new Map([...waits].filter(([key]) => ids.has(key))));
  return <div className="ct-status">
    <span role="status">Dispatch · {line}</span>
    <button type="button" className="link-btn" onClick={() => setState({ view: "dispatch" })}>View board →</button>
    <button type="button" className="link-btn" aria-label="Hide plan status" onClick={hide}>×</button>
  </div>;
}

function ChatReview({ items, back, close, planned, instruction }: {
  instruction: string;
  items: DispatchItem[];
  back: () => void;
  close: () => void;
  planned: (id: string) => void;
}) {
  useTopEscape(back);
  return (
    <Scrim onMouseDown={e => e.target === e.currentTarget && back()}>
      <RouteReview instruction={instruction} items={items} onBack={back} onClose={close} onChatDispatch={planned} explain={!familiar} />
    </Scrim>
  );
}

interface Props {
  text: string;
  box: RefObject<HTMLTextAreaElement | null>;
  /** Read already offers this thread's saved commands. */
  agentId?: string;
  disabled?: boolean;
  type?: (next: string) => void;
  files?: string[];
  source?: string;
}

export function ChatTools({ text, box, agentId, disabled, type, files, source }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  // Keep edits across an accidental click outside. Discard them if the
  // chat draft changes, so a different message never gets an old plan.
  const saved = useRef<{ source: string; copy: string } | null>(null);
  const [copy, edit] = useState<string | null>(null);
  const [pointing, point] = useState(false);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [review, setReview] = useState<DispatchItem[] | null>(null);
  const [dismissed, dismiss] = useState<string | null>(null);
  const [tab, select] = useState<"Plan" | "Memory" | "Needs you">("Plan");
  const intent = !disabled && dismissed !== text ? chatIntent(text) : undefined;
  const count = available && !disabled && dismissed !== text ? listSuggestion(planDraft(text).words) : 0;
  const open = copy !== null && !review;
  useEffect(() => {
    if (dismissed !== text) dismiss(null);
    if (saved.current?.source !== text) saved.current = null;
  }, [text]);
  function change(value: string) {
    const clean = stripHidden(value).text;
    saved.current = { source: text, copy: clean };
    edit(clean);
  }
  function close() {
    edit(null);
    setReview(null);
    if (count || intent) dismiss(text);
    box.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return;
    const el = panel.current;
    const anchor = trigger.current;
    const composer = box.current;
    function position() {
      const r = anchor.getBoundingClientRect();
      const top = Math.min(r.top, composer?.getBoundingClientRect().top ?? r.top);
      const above = top > innerHeight - r.bottom;
      el.style.maxHeight = Math.max(140, (above ? top : innerHeight - r.bottom) - 18) + "px";
      el.style.left = Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8)) + "px";
      el.style.top = Math.max(8, above ? top - el.offsetHeight - 6 : r.bottom + 6) + "px";
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(el);
    window.addEventListener("resize", position);
    (el.querySelector<HTMLElement>("input[type=search], textarea") ?? el).focus({ preventScroll: true });
    // Answering another thread may remove the focused control.
    function escape(e: KeyboardEvent) {
      if (e.target === document.body && e.key === "Escape" && !e.isComposing) {
        e.stopPropagation();
        close();
      }
    }
    document.addEventListener("keydown", escape, true);
    function outside(e: Event) {
      if (e.target instanceof Element && !el.contains(e.target) && !anchor.contains(e.target) && !e.target.closest(".quick-menu")) {
        edit(null);
        if (count || intent) dismiss(text);
      }
    }
    document.addEventListener("pointerdown", outside, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [open, box, count, intent, text]);
  if (!available) return agentId ? <QuickButton session={{ Agent: agentId }} reading className="rd-quick" /> : null;
  const split = planDraft(copy ?? "");
  const total = parseList(split.words).length;
  const insert = type && !disabled ? (words: string) => type([text, words].filter(Boolean).join("\n\n")) : undefined;
  return <>
    {pointing && insert && <PointAt insert={words => { point(false); insert(words); close(); }} cancel={() => { point(false); close(); }} />}
    {batchId && <PlanStatus id={batchId} hide={() => setBatchId(null)} />}
    <button type="button" ref={trigger} className={`ct-button${count || intent ? " is-list" : ""}`} aria-haspopup="dialog"
      title="Plan work, find memories or answer questions" aria-controls={open ? id : undefined} aria-expanded={open}
      onClick={() => {
        if (open) return close();
        select(intent ?? "Plan");
        edit(disabled ? "" : saved.current?.copy ?? stripHidden(text).text);
      }}>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <rect x="1.5" y="1.5" width="5" height="5" rx="1.4"/><rect x="1.5" y="9.5" width="5" height="5" rx="1.4"/>
        <rect x="9.5" y="9.5" width="5" height="5" rx="1.4"/><path d="M9 4h6m-3-3v6"/>
      </svg>
      {count ? `Plan ${count} tasks` : intent === "Memory" ? "Find in memory" : intent === "Needs you" ? "See questions" : intent ? "Plan work" : "Tools"}
    </button>
    {open && createPortal(
      <div className="ct-panel" ref={panel} tabIndex={-1} role="dialog" aria-label="Chat tools" id={id}
        onSubmit={e => e.stopPropagation()}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === "Escape" && !e.nativeEvent.isComposing) close();
        }}>
        <div className="ct-row">
          <div className="ct-tabs">{(["Plan", "Memory", "Needs you"] as const).map(label =>
            <button type="button" key={label} aria-pressed={tab === label} onClick={() => { select(label); panel.current?.scrollTo(0, 0); }}>{label}</button>
          )}</div>
          <button type="button" className="link-btn ct-close" aria-label="Close tools" onClick={close}>×</button>
        </div>
        {tab === "Memory" ? <ChatMemory initial={intent === "Memory" ? text : ""} files={files ?? []} agentId={agentId ?? source}
          insert={insert} close={close} /> : tab === "Needs you" ? <ChatNeeds close={close} /> : <>
        <p>One task per line. Review uses AI to suggest projects. You confirm before work starts.</p>
        <textarea aria-label="Tasks to plan" rows={3} placeholder="Type, dictate or paste a list" value={copy ?? ""} onChange={e => change(e.target.value)} />
        {split.when && <p role="status">Review schedule separately · {split.when}</p>}
        <div className="ct-row">
          {!copy?.trim() ? <button type="button" className="link-btn" onClick={() => {
            change("Fix the checkout error\nTest the fix on Linux\nUpdate the release notes");
            panel.current?.querySelector("textarea")?.focus();
          }}>Try an example</button>
          : copy !== text && text && !disabled ? <button type="button" className="link-btn" onClick={() => change(text)}>Reset to draft</button>
          : <span>{text && !disabled ? "Text only · Draft unchanged" : "Nothing started yet"}</span>}
          <button type="button" className="btn btn-primary" disabled={!total} onClick={() => setReview(makeItems(parseList(split.words)))}>
            {total ? `Review ${total} ${total === 1 ? "task" : "tasks"}` : "Review tasks"} →
          </button>
        </div>
        <ChatQueue />
        <Capacity />
        <div className="ct-row">
          {agentId && <QuickButton session={{ Agent: agentId }} reading onSent={close} />}
          <button type="button" className="link-btn" onClick={() => { close(); setState({ view: "dispatch" }); }}>Open Dispatch board →</button>
        </div>
        {insert && <button type="button" className="link-btn" onClick={() => { edit(null); point(true); }}>Point at something in Observatory</button>}
        {agentId && <p>Select text in a reply to keep it or ask about it.</p>}
        </>}
      </div>, document.body)}
    {review && <ChatReview instruction={split.when} items={review} back={() => setReview(null)} close={close} planned={id => {
      setBatchId(id);
      saved.current = null;
      familiar = true;
      try { localStorage.setItem(DISCOVERED, "1"); } catch { /* window only */ }
    }} />}
  </>;
}
