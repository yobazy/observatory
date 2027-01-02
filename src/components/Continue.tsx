// "Continue with…": offered under a thread's band when it stops at a usage
// limit or is flagged stuck, on the Read view's limit card, on stuck rows in
// the triage queue, and in the thread's right-click menu. The model menu
// under the reply box lists the agents too (StripMenus.tsx). The dialog lists the agents from other CLIs
// (continuation.ts) and one click starts the pick in the same checkout
// (continueThread.ts). The strip also links a thread to the one it was
// continued from, and to the ones that continue it.
import { nameIn } from "../nebula/copies";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cardOffers } from "../nebula/cardOffers";
import { choicesFor, continueReason, continueThread } from "../nebula/continueThread";
import { continuedFrom, continuedIn, type ContinueChoice, type ContinueWhy } from "../nebula/continuation";
import { KIND_LABEL } from "../nebula/status";
import { flash, openSettings, useAppState } from "../nebula/store";
import { useStuck } from "../nebula/stuck";
import type { Agent, AgentKind } from "../nebula/types";
import { selectAgent } from "./selectAgent";
import { Scrim } from "./Scrim";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface ContinueAsk {
  agent: Agent;
  why: ContinueWhy;
  reason?: string | null;
}

/** Pick the agent to continue a thread in. One click starts it. */
export function ContinueDialog({ agent, why, reason, onClose }: ContinueAsk & { onClose: () => void }) {
  const state = useAppState();
  const [list, setList] = useState<{ choices: ContinueChoice[]; first: AgentKind | null; preferred: AgentKind } | null>(null);
  const [busy, setBusy] = useState<AgentKind | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const busyRef = useRef(false);
  busyRef.current = busy !== null;

  // Once per thread: the agent object changes with every status update.
  useEffect(() => {
    void choicesFor(agent).then(setList);
  }, [agent.id, agent.kind]);
  useEffect(() => {
    // The picked agent, else the first that can take it, else Cancel.
    const el = dialog.current;
    if (list && el) [".continue-choice.is-on", ".continue-choice:not(:disabled)", ".btn"].map((q) => el.querySelector<HTMLElement>(q)).find(Boolean)?.focus();
  }, [list]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busyRef.current && close.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const start = async (kind: AgentKind) => {
    if (busy) return;
    setBusy(kind);
    try {
      if (await continueThread(agent, kind, why, reason)) close.current();
    } catch (e) {
      flash(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const branch = nameIn(state.worktrees[agent.worktree_id]);
  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={dialog} className="dialog dialog-narrow continue-dialog" role="dialog" aria-modal="true" aria-labelledby="continue-title">
        <h2 id="continue-title">Continue {agent.name} in…</h2>
        <p className="dialog-note">
          A new thread starts {branch ? `on ${branch} ` : ""}in the same checkout, with this one's last turns and where its whole transcript is. This
          one stays as it is.
        </p>
        {list && list.choices.length > 0 && (
          <div className="continue-choices" role="group" aria-labelledby="continue-title">
            {list.choices.map((c) => (
              <button
                key={c.kind}
                className={`continue-choice${c.kind === list.first ? " is-on" : ""}`}
                disabled={!!c.unavailable || busy !== null}
                onClick={() => void start(c.kind)}
                title={c.unavailable ?? `Start ${KIND_LABEL[c.kind]} on this checkout`}
              >
                <span className="continue-name">{KIND_LABEL[c.kind]}</span>
                <span className="continue-note">{busy === c.kind ? "Starting…" : (c.unavailable ?? (c.kind === list.preferred ? "Your default agent" : ""))}</span>
              </button>
            ))}
          </div>
        )}
        {list && list.choices.length === 0 && (
          <p className="continue-none">
            No agent from another CLI is turned on.{" "}
            <button
              className="link-btn"
              onClick={() => {
                onClose();
                openSettings({ tab: "Agents" });
              }}
            >
              Turn one on in Settings
            </button>
          </p>
        )}
        <footer className="dialog-foot">
          <span className="hint">Another session of the same CLI shares its usage limit, so it isn't offered.</span>
          <button type="button" className="btn" onClick={onClose} disabled={busy !== null}>
            Cancel
          </button>
        </footer>
      </div>
    </Scrim>
  );
}

/** "Continue with…" as a button, with its dialog. */
export function ContinueButton({ className = "btn btn-sm", ...ask }: ContinueAsk & { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={className} onClick={() => setOpen(true)} title="Start an agent from another CLI on this checkout, where this one stopped">
        Continue with…
      </button>
      {open && <ContinueDialog {...ask} onClose={() => setOpen(false)} />}
    </>
  );
}

function ThreadLink({ id }: { id: string }) {
  const a = useAppState().agents[id];
  if (!a) return null;
  return (
    <button className="link-btn continue-thread" onClick={() => selectAgent(a)} title={`Open ${a.name}`}>
      {a.name}
    </button>
  );
}

/** Under a thread's band: where it was continued from or in, and while it's
 *  stopped at a usage limit or stuck (and not continued yet), the offer.
 *  A limit's is left to the thread's own limit card while that makes it
 *  (cardOffers.ts). */
export function ContinueStrip({ agent }: { agent: Agent }) {
  const state = useAppState();
  const stuck = useStuck();
  const from = continuedFrom(state.prefs, agent.id);
  const into = continuedIn(state.prefs, agent.id).filter((id) => state.agents[id]);
  const carded = useSyncExternalStore(cardOffers.subscribe, () => cardOffers.has(agent.id));
  const reason = into.length ? null : continueReason(state, stuck, agent);
  const offer = carded && reason?.why === "limit" ? null : reason;
  const fromShown = !!from && !!state.agents[from];
  if (!fromShown && !into.length && !offer) return null;
  return (
    <div className={`continue-strip${offer ? " is-offer" : ""}`} aria-label="Continuation">
      {fromShown && (
        <span className="continue-link">
          Continued from <ThreadLink id={from!} />
        </span>
      )}
      {into.length > 0 && (
        <span className="continue-link">
          Continued in{" "}
          {into.map((id, i) => (
            <span key={id}>
              {i > 0 && ", "}
              <ThreadLink id={id} />
            </span>
          ))}
        </span>
      )}
      {offer && (
        <>
          <span className="continue-why" title={offer.reason ?? undefined}>
            {offer.why === "limit" ? "Stopped at its usage limit" : `Stuck: ${offer.reason}`}
          </span>
          <ContinueButton className="btn btn-sm btn-primary" agent={agent} why={offer.why} reason={offer.reason} />
        </>
      )}
    </div>
  );
}
