// The Read view's reply box and what's around it: the draft (kept per
// thread, drafts.ts), the pickers, what you tapped or pointed at, Send and
// Send & next; the messages queued for when the turn ends; and the next
// prompts suggested under the latest reply.
import { useEffect, useMemo, useState, type RefObject } from "react";
import { runSuggester, sendInput } from "../../nebula/client";
import { buildSuggestPrompt, freshReply, previewSuggestions, readSuggestions, suggestCommand } from "../../nebula/nextprompts";
import type { DesktopPrefs } from "../../nebula/theme";
import { draftFor, keepDraft, onDraftAdded, withoutToken } from "../../nebula/drafts";
import { rubOut, unsentLine } from "../../nebula/typed";
import { choose, tokenAt, type Pick } from "../../nebula/pickers";
import { enqueue, isIdle, queuedSentAt, unqueue, type Queued } from "../../nebula/queue";
import { due } from "../../nebula/queuegate";
import { when } from "../../nebula/limitCard";
import { flash, getState } from "../../nebula/store";
import { CATCH_UP } from "../../nebula/replycard";
import type { Entry } from "../../nebula/transcript";
import type { Agent } from "../../nebula/types";
import type { Choice, Question } from "../../nebula/screen";
import { AskChoices } from "../AskStrip";
import { Attached } from "../ReaderAttach";
import { StopButton } from "../ReaderArrival";
import { QuickButton } from "../QuickMenu";
import { PickerMenu, usePicks } from "./Pickers";
import { ContextGauge } from "./ContextGauge";
import type { TContext } from "../../nebula/contextGauge";

export interface Draft {
  draft: string;
  /** Set the draft from outside the box: the caret goes to its end. */
  setDraft: (text: string) => void;
  /** The box's own typing, with where the caret is. */
  type: (text: string, caret: number) => void;
  caret: number;
  setCaret: (at: number) => void;
}

/** The thread's draft, kept (drafts.ts) as you type. What you typed in the
 *  terminal and didn't send comes over into it; a file sent from the Files
 *  list lands in it. */
export function useDraft(agent: Agent, box: RefObject<HTMLTextAreaElement | null>): Draft {
  const [draft, setDraftState] = useState(() => draftFor(agent.id));
  const [caret, setCaret] = useState(0);
  const type = (text: string, at: number) => {
    keepDraft(agent.id, text);
    setDraftState(text);
    setCaret(at);
  };
  // Text set from elsewhere leaves the caret at its end, so a picker
  // doesn't open on where it used to be. Typing sets it right after.
  const setDraft = (text: string) => type(text, text.length);
  // What you typed in the terminal and didn't send comes over into the box,
  // and off the terminal's line: left there, it would go out unseen in
  // front of whatever you send from here.
  useEffect(() => {
    if (!agent.alive || agent.status === "needs_feedback") return;
    const line = unsentLine(agent.id);
    if (!line?.trim()) return;
    sendInput({ Agent: agent.id }, rubOut(line)).then(
      () => {
        const had = draftFor(agent.id);
        setDraft(had.trim() ? `${had.trimEnd()}\n${line}` : line);
      },
      () => {},
    );
  }, []);
  // A file sent here from the Files list lands in the box, ready to say why.
  useEffect(
    () =>
      onDraftAdded((id) => {
        if (id !== agent.id) return;
        setDraftState(draftFor(id));
        requestAnimationFrame(() => {
          const el = box.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        });
      }),
    [agent.id],
  );
  return { draft, setDraft, type, caret, setCaret };
}

export interface Pointed {
  entry: number;
  quote: string;
  shot: string | null;
  passage?: boolean;
}

/** The bottom of the Read view: the terminal's question when it's waiting
 *  on one, else the reply box. */
export function Composer(p: {
  agent: Agent;
  root: string;
  box: RefObject<HTMLTextAreaElement | null>;
  d: Draft;
  question: Question | null;
  leaving: string | null;
  onChoice: (c: Choice) => void;
  onTerminal: () => void;
  waiting: boolean;
  /** The next thread waiting on you, for Send & next. */
  nextName: string | null;
  goNext: () => void;
  pointed: Pointed | null;
  unpoint: () => void;
  /** Answers tapped, said as they'll go ("1A 2B"), with a way to clear them. */
  tappedText: string;
  clearTaps: () => void;
  /** What the latest card recommends, offered in the empty box. */
  ghost: string;
  takeGhost: () => void;
  outgoing: string;
  canSend: boolean;
  atPrompt: boolean;
  /** Your message is a thread's ("Message storefront"), with chat bubbles. */
  messageTo: string | null;
  send: (thenNext: boolean) => void;
  /** How full its context is, for the gauge beside the box. */
  context?: TContext;
}) {
  const { agent, d, box, waiting, question } = p;
  const { draft } = d;
  // The pickers: `/` at the start for commands and skills, `@` for files.
  // Esc shuts one until the text changes.
  const [pickAt, setPickAt] = useState(0);
  const [pickShut, setPickShut] = useState<string | null>(null);
  const token = useMemo(() => (pickShut === draft ? null : tokenAt(draft, d.caret)), [draft, d.caret, pickShut]);
  const offered = usePicks(p.root, token);
  const picking = !!token && offered.length > 0;
  useEffect(() => setPickAt(0), [token?.kind, token?.query]);
  const pickIt = (pk: Pick) => {
    if (!token) return;
    const next = choose(draft, token, pk.name);
    d.type(next.text, next.caret);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  return (
    <div className="rd-compose">
      {waiting && question ? (
        <div className="rd-ask">
          {p.leaving && <h4 className="rd-ask-leaving">Leaving {p.leaving}</h4>}
          {question.detail && <pre className="rd-ask-detail">{question.detail.join("\n")}</pre>}
          {question.prompt && <p className="rd-wait">{question.prompt}</p>}
          <AskChoices question={question} onPick={p.onChoice} />
        </div>
      ) : null}
      {waiting && p.nextName && (
        <button className="link-btn rd-sendnext" onClick={p.goNext} title={`Leave this for now and open ${p.nextName}, the next thread waiting on you (⌘↵)`}>
          Next <span className="rd-sendnext-name">→ {p.nextName}</span> <kbd>⌘↵</kbd>
        </button>
      )}
      {waiting && question ? null : waiting ? (
        <p className="rd-wait">
          It's waiting on a choice in the terminal.{" "}
          <button className="link-btn" onClick={p.onTerminal}>
            Answer there
          </button>
        </p>
      ) : (
        <>
          {p.pointed && (
            <span className="rd-picked rd-pointed" title={p.pointed.shot ?? "No screenshot"}>
              <span className="rd-quote">
                {p.pointed.passage ? "On" : "About"} “{p.pointed.quote}”
              </span>
              <button className="link-btn" onClick={p.unpoint} aria-label="Stop pointing at that reply">
                ×
              </button>
            </span>
          )}
          {p.tappedText && (
            <span className="rd-picked" title={p.tappedText}>
              <span className="rd-picked-text">{p.tappedText}</span>
              <button className="link-btn" onClick={p.clearTaps} aria-label="Clear the answers">
                ×
              </button>
            </span>
          )}
          <Attached
            draft={draft}
            from={agent.id}
            onRemove={(token) => {
              d.setDraft(withoutToken(draft, token));
              box.current?.focus();
            }}
          />
          {picking && token && <PickerMenu kind={token.kind} picks={offered} at={pickAt} onChoose={pickIt} onHover={setPickAt} />}
          <QuickButton session={{ Agent: agent.id }} reading className="rd-quick" />
          <textarea
            ref={box}
            data-composer
            rows={2}
            value={draft}
            placeholder={
              p.ghost
                ? `${p.ghost}    Tab to use it`
                : p.pointed
                  ? p.pointed.passage
                    ? "What do you want to ask or change about it?"
                    : "What should change about it?"
                  : p.tappedText
                    ? "Add anything else, or just send"
                    : isIdle(agent)
                      ? p.messageTo
                        ? `Message ${p.messageTo}`
                        : `Reply to ${agent.name}`
                      : p.canSend
                        ? `Reply to ${agent.name}. Its agents keep working`
                        : `Queue a reply for when ${agent.name} is done${agent.status === "running" ? ", or ⌃C to stop it" : ""}`
            }
            aria-label="Reply"
            aria-autocomplete="list"
            aria-expanded={picking}
            aria-controls={picking ? "rd-picker" : undefined}
            aria-activedescendant={picking ? `rd-pick-${pickAt}` : undefined}
            onChange={(e) => d.type(e.target.value, e.target.selectionStart)}
            onSelect={(e) => d.setCaret(e.currentTarget.selectionStart)}
            onKeyDown={(e) => {
              if (picking && !e.nativeEvent.isComposing) {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const step = e.key === "ArrowDown" ? 1 : -1;
                  setPickAt((i) => (i + step + offered.length) % offered.length);
                  return;
                }
                if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.metaKey) {
                  e.preventDefault();
                  pickIt(offered[pickAt] ?? offered[0]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setPickShut(draft);
                  return;
                }
              }
              if (e.key === "Tab" && !e.shiftKey && p.ghost) {
                e.preventDefault();
                p.takeGhost();
              } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                // Enter sends, like the terminal; Shift-Enter starts a new line;
                // ⌘-Enter sends and opens the next thread waiting on you.
                e.preventDefault();
                if (!e.repeat) p.send(e.metaKey && !!p.nextName);
              }
            }}
          />
          <ContextGauge context={p.context} agent={agent.id} />
          {agent.status === "running" && !p.atPrompt && !p.outgoing ? (
            <StopButton agent={agent} />
          ) : (
            <button className="btn btn-primary" disabled={!p.outgoing} onClick={() => p.send(false)} title="Send (↵). Shift-↵ for a new line">
              {p.canSend ? "Send" : "Queue"}
            </button>
          )}
          {p.nextName && (
            <button
              className="link-btn rd-sendnext"
              onClick={() => p.send(true)}
              title={`${p.outgoing ? `${p.canSend ? "Send" : "Queue"} this, then open` : "Open"} ${p.nextName}, the next thread waiting on you (⌘↵)`}
            >
              {p.outgoing ? (p.canSend ? "Send & next" : "Queue & next") : "Next"} <span className="rd-sendnext-name">→ {p.nextName}</span> <kbd>⌘↵</kbd>
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** Messages queued for when the turn ends, each to send now, edit or take
 *  back. */
export function QueueRows({
  agent,
  queue,
  atPrompt,
  onSendNow,
  onEdit,
}: {
  agent: Agent;
  queue: Queued[];
  atPrompt: boolean;
  onSendNow: (q: Queued) => void;
  onEdit: (q: Queued) => void;
}) {
  const goes = atPrompt || isIdle(agent);
  const now = Date.now();
  // The queue goes in order: what's behind a continue held for a limit's reset waits for it too.
  const held = queue.findIndex((q) => !due(q, now));
  return queue.map((q, i) => (
    <div key={q.id} className="rd-you is-queued">
      {q.text}
      <span className="rd-queued-bar">
        <span>
          {!due(q, now)
            ? `Queued, sent ${when(q.notBefore!, now)} when the limit resets`
            : held >= 0 && held < i
              ? "Queued, sent after the limit resets"
              : atPrompt && q.afterAgents
                ? "Queued, sent when its agents finish"
                : goes
                  ? "Queued. Its turn is over, so it goes in a moment"
                  : "Queued, sent when its turn ends"}
        </span>
        {goes && due(q, now) && (
          <button className="link-btn" onClick={() => onSendNow(q)}>
            Send now
          </button>
        )}
        <button
          className="link-btn"
          onClick={() => {
            unqueue(agent.id, q.id);
            onEdit(q);
          }}
        >
          Edit
        </button>
        <button className="link-btn" onClick={() => unqueue(agent.id, q.id)}>
          Take back
        </button>
      </span>
    </div>
  ));
}

/** Catch me up: asks for a fresh card, where it stands and every decision
 *  still open. It stays busy until a reply follows your ask, or the agent
 *  stops after it went out. A queued ask goes out when the turn before it
 *  ends; taken back or edited instead, it's not coming. `hidden` while the
 *  thread waits on a choice: it stays mounted, so it still knows it asked. */
export function CatchUp({
  hidden,
  agent,
  entries,
  queue,
  turnEndedAt,
}: {
  hidden: boolean;
  agent: Agent;
  entries: Entry[];
  queue: Queued[] | undefined;
  turnEndedAt: number | null;
}) {
  // Asked after this entry, at this time; `queued` is its id in the queue.
  const [catching, setCatching] = useState<{ after: number; at: number; queued: string | null } | null>(null);
  const caughtUp = useMemo(() => {
    if (catching === null) return false;
    const { queued } = catching;
    const sent = queued === null ? catching.at : queuedSentAt(queued);
    if (sent === undefined) return !(queue ?? []).some((q) => q.id === queued);
    const ask = entries.find((e) => e.kind === "you" && e.n > catching.after && e.text.trim() === CATCH_UP);
    if (ask && entries.some((e) => e.kind === "claude" && e.n > ask.n)) return true;
    return agent.status !== "running" && agent.status_changed_at > sent;
  }, [catching, queue, entries, agent.status, agent.status_changed_at]);
  useEffect(() => {
    if (caughtUp) setCatching(null);
  }, [caughtUp]);
  const busy = catching !== null;
  if (hidden) return null;
  return (
    <button
      className={`link-btn rd-catchup${busy ? " is-busy" : ""}`}
      disabled={busy}
      aria-busy={busy}
      onClick={() => {
        const asked = { after: entries[entries.length - 1].n, at: Date.now(), queued: null };
        setCatching(asked);
        void enqueue(agent, CATCH_UP, { turnEndedAt }).then(
          (how) => {
            // The ask just went on the end of the queue.
            const id = getState().queue[agent.id]?.at(-1)?.id ?? null;
            if (how === "queued") setCatching((c) => (c === asked ? { ...asked, queued: id } : c));
            flash(how === "queued" ? `Queued for ${agent.name}: catch you up` : `Asked ${agent.name} to catch you up`);
          },
          () => {
            setCatching(null);
            flash(`Couldn't ask ${agent.name} to catch you up`, 6000);
          },
        );
      }}
      title={busy ? `${agent.name} is writing you a fresh card` : "Ask for a fresh card: where it stands, and every decision still open"}
    >
      <span className="rd-catchup-icon" aria-hidden>
        ↻
      </span>{" "}
      {busy ? "Catching you up…" : "Catch me up"}
    </button>
  );
}

/** Next prompts suggested for a thread's latest reply, keyed by thread and
 *  entry; asked once per reply for as long as the app runs. */
const nextFor = new Map<string, string[] | "asking">();

/** What you might send next, asked of a cheap model once the latest reply
 *  is in and the agent has stopped. Only for a reply that's new to you, not
 *  an old thread opened to read. Null while there's nothing to offer. */
export function useSuggestions(agent: Agent, thread: string, latest: Entry | undefined, entries: Entry[], prefs: DesktopPrefs): string[] | null {
  const key = latest ? `${thread}:${latest.n}` : "";
  const [, setGot] = useState(0);
  const next = key ? nextFor.get(key) : undefined;
  // Taken when the thread opens, before opening marks it seen.
  const opened = useMemo(() => ({ unseen: agent.unseen, worked: { current: false } }), [agent.id]);
  if (!isIdle(agent)) opened.worked.current = true;
  const suggesting = !!suggestCommand(prefs.suggestNext, prefs.suggestCommand) && isIdle(agent) && freshReply(opened.unseen, opened.worked.current);
  useEffect(() => {
    if (!key || !latest || !suggesting || nextFor.has(key)) return;
    const you = [...entries].reverse().find((e) => e.kind === "you" && e.n < latest.n)?.text ?? "";
    if (!latest.text.trim()) return;
    nextFor.set(key, "asking");
    runSuggester(buildSuggestPrompt(you, latest.text), previewSuggestions).then(
      (text) => {
        nextFor.set(key, readSuggestions(text) ?? []);
        setGot((n) => n + 1);
      },
      // Off, missing or slow: no chips, and no asking again for this reply.
      () => nextFor.set(key, []),
    );
  }, [key, suggesting]);
  return suggesting && Array.isArray(next) && next.length ? next : null;
}

/** What you might send next, as chips under the latest reply: one goes in
 *  the reply box, to send as is or change first. */
export function NextChips({ prompts, onChoose }: { prompts: string[]; onChoose: (p: string) => void }) {
  return (
    <div className="rd-next" role="group" aria-label="Suggested next prompts">
      {prompts.map((p) => (
        <button key={p} className="rd-next-chip" title="Put this in the reply box, to send as is or change first" onClick={() => onChoose(p)}>
          {p}
        </button>
      ))}
    </div>
  );
}
