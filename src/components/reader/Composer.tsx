// The Read view's reply box and what's around it: the terminal's question
// when it's waiting on one (with a field to turn it down in your own words),
// what you tapped, pointed at or pasted, Send and Send & next.
//
// Keys in the box: ↵ sends (or queues, mid-turn), ⌥↵ does the other for that
// one message (steer.ts), ⇧⌥↵ sends the first queued message now, ⌘↵ sends
// and opens the next thread waiting on you, Tab (or → in an empty box) takes the faint suggestion.
// ↑ in an empty box brings back what you sent before (promptHistory.ts).
// Esc shuts a picker, then a pasted text's preview, then drops what you
// quoted, pointed at or tapped, and only then stops the turn, as ⌃C does.
import type { Along } from "../blocks/useAlong";
import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { withoutToken } from "../../nebula/drafts";
import { stopTurn } from "../../nebula/actions";
import { isIdle, type Queued } from "../../nebula/queue";
import { due } from "../../nebula/queuegate";
import { flash } from "../../nebula/store";
import { declineOf } from "../../nebula/approvals";
import { onEdgeLine, recallStep, type Recall } from "../../nebula/promptHistory";
import { LABEL, chordAction, chordPreview, isCommand, sendModes, sendTitle, type SendHow, type SendState } from "../../nebula/steer";
import { cardOf } from "../../nebula/askCard";
import type { Agent } from "../../nebula/types";
import type { Choice, Question } from "../../nebula/screen";
import type { TContext } from "../../nebula/contextGauge";
import type { Gate } from "../../nebula/offlineThread";
import { AskDetail, AskPrompt, AskSteps } from "../AskDetail";
import { Attached } from "../ReaderAttach";
import { StopButton } from "../ReaderArrival";
import { QuickButton } from "../QuickMenu";
import { StripMenus } from "./StripMenus";
import { ReplyBox } from "./ReplyBox";
import { AskWithWords } from "./Answered";
import { PasteChips, type PasteBox } from "./Pastes";
import { useChordHeld } from "./useChordHeld";
import type { CardHow } from "./Queue";
import type { Draft, Pointed } from "./useDraft";
import "./reply.css";

export type { Draft, Pointed } from "./useDraft";
export { useDraft } from "./useDraft";

/** The bottom of the Read view: the terminal's question when it's waiting
 *  on one, else the reply box. */
export function Composer(p: {
  agent: Agent;
  root: string;
  box: React.RefObject<HTMLTextAreaElement | null>;
  d: Draft;
  question: Question | null;
  leaving: string | null;
  onChoice: (c: Choice) => void;
  /** Turn the question down and tell it what to do instead. */
  onDecline: (c: Choice, words: string) => void;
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
  /** The forms and lists of the reply above that go with it. */
  along: Along;
  /** What the latest card recommends, offered in the empty box. */
  ghost: string;
  takeGhost: () => void;
  outgoing: string;
  /** Whether a reply sends now or queues, or why it can't go at all (its
   *  machine is out of reach: the box waits, saying so). */
  gate: Gate;
  atPrompt: boolean;
  /** Your message is a thread's ("Message storefront"), with chat bubbles. */
  messageTo: string | null;
  send: (thenNext: boolean, how?: SendHow) => void;
  /** How full its context is, for the strip under the box. */
  context?: TContext;
  /** What you sent before, oldest first, for ↑. */
  history: string[];
  pastes: PasteBox;
  /** Mid-turn, and whether its CLI can't take a message then. */
  working: boolean;
  interrupts: boolean;
  /** The first queued message, for ⇧⌥↵. */
  head: Queued | null;
  sendHead: (how: CardHow) => void;
  /** ⌥ held over an empty box lights the first queued message. */
  onLit: (lit: boolean) => void;
}) {
  const { agent, d, box, waiting, question, pastes } = p;
  const { canSend, blocked } = p.gate;
  const { draft } = d;
  const root = useRef<HTMLDivElement>(null);
  const recall = useRef<Recall | null>(null);
  // Only a queued message that could go now: not one held for a limit's
  // reset, open to edit, or already on its way.
  const head = p.head && due(p.head) && !p.head.editing && !p.head.sending ? p.head : null;
  const state: SendState = {
    working: p.working,
    canSend,
    interrupts: p.interrupts,
    hasDraft: !!p.outgoing,
    hasHead: !!head,
    command: isCommand(p.outgoing),
  };
  const headCommand = !!head && isCommand(head.text);
  const offers = sendModes(state).alt !== null || !!head;
  const held = useChordHeld(root, offers && !waiting && !blocked);
  const preview = held ? chordPreview(state) : null;
  const lit = !!preview && !p.outgoing;
  useEffect(() => p.onLit(lit), [lit]);
  const decline = useMemo(() => declineOf(question), [question]);
  const stop = () =>
    stopTurn(agent).then(
      () => flash(`Stopped ${agent.name}`, 1500),
      () => flash(`Couldn't stop ${agent.name}`, 4000),
    );
  const chord = (alt: boolean, shift: boolean, repeat: boolean) => {
    const act = chordAction(state, { alt, shift, repeat }, headCommand);
    if (!act) return;
    if ("head" in act) p.sendHead(act.head);
    else p.send(false, act.box);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, picking: boolean) => {
    if (picking || e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    if (e.key === "Escape") {
      // The rungs after the picker's: the pasted text's preview, then what
      // the reply quotes or answers, then the turn itself.
      if (pastes.peek) pastes.closePeek();
      else if (p.pointed || p.tappedText || p.along.names.length) {
        p.along.leaveOut();
        p.unpoint();
        p.clearTaps();
      } else if (agent.status === "running" && !p.atPrompt) void stop();
      else return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !pastes.list.length) {
      const back = e.key === "ArrowUp";
      const step = () => {
        const s = recallStep(p.history, recall.current, el.value, back);
        if (!s) return false;
        recall.current = s.recall;
        d.setDraft(s.draft);
        requestAnimationFrame(() => el.setSelectionRange(s.draft.length, s.draft.length));
        return true;
      };
      if (!draft) {
        if (step()) e.preventDefault();
        return;
      }
      if (recall.current?.text !== draft || !onEdgeLine(draft, el.selectionStart, el.selectionEnd, back)) return;
      // A line the box wraps: the caret moves within it first, and only a
      // press that leaves it where it was (or at the very start or end)
      // steps through what you sent.
      const before = el.selectionStart;
      requestAnimationFrame(() => {
        if (el.value !== recall.current?.text) return;
        const after = el.selectionStart;
        if (after === before || after === (back ? 0 : el.value.length)) step();
      });
      return;
    }
    // Tab takes the faint suggestion; so does → in the empty box, as in Orca.
    const plain = !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey;
    if (p.ghost && ((e.key === "Tab" && !e.shiftKey) || (e.key === "ArrowRight" && plain && !draft))) {
      e.preventDefault();
      p.takeGhost();
      return;
    }
    if (e.key !== "Enter" || (e.shiftKey && !e.altKey)) return;
    // ↵ sends, like the terminal; ⇧↵ starts a new line; ⌘↵ sends and opens
    // the next thread waiting on you; ⌥ and ⇧⌥ steer (steer.ts).
    e.preventDefault();
    if (e.metaKey && !e.altKey) {
      if (!e.repeat) p.send(!!p.nextName);
      return;
    }
    chord(e.altKey, e.shiftKey, e.repeat);
  };
  return (
    <div className="rd-compose" ref={root}>
      {waiting && question ? (
        <div className="rd-ask">
          {p.leaving && !cardOf(question)?.leave && <h4 className="rd-ask-leaving">Leaving {p.leaving}</h4>}
          {question.steps && <AskSteps steps={question.steps} />}
          {question.detail && <AskDetail q={question} agent={agent} />}
          <AskPrompt q={question} className="rd-wait" />
          <AskWithWords key={question.prompt} question={question} decline={decline} agent={agent} onPick={p.onChoice} onDecline={p.onDecline} />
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
          {p.along.names.length > 0 && (
            <span className="rd-picked rd-along" title={p.along.text}>
              <span className="rd-picked-text">+ {p.along.names.join(", ")}</span>
              <button className="link-btn" onClick={p.along.leaveOut} aria-label="Leave these answers out">
                ×
              </button>
            </span>
          )}
          <PasteChips box={pastes} onFocusBox={() => box.current?.focus()} />
          <Attached
            draft={draft}
            files={d.files}
            from={agent.id}
            onRemove={(token) => {
              d.setDraft(withoutToken(draft, token));
              box.current?.focus();
            }}
          />
          <QuickButton session={{ Agent: agent.id }} reading className="rd-quick" />
          <ReplyBox
            box={box}
            root={p.root}
            text={d.words}
            caret={d.caret}
            composer
            suggestion={!!p.ghost && !blocked}
            onType={d.type}
            onCaret={d.setCaret}
            onPaste={pastes.onPaste}
            onKeyDown={onKey}
            disabled={!!blocked}
            placeholder={
              blocked
                ? blocked
                : p.ghost
                ? `${p.ghost}    Tab to use it`
                : p.pointed
                  ? p.pointed.passage
                    ? "What do you want to ask or change about it?"
                    : "What should change about it?"
                  : p.tappedText
                    ? "Add anything else, or just send"
                    : pastes.list.length || d.files.length
                      ? "Say what it's for, or just send"
                      : isIdle(agent)
                        ? p.messageTo
                          ? `Message ${p.messageTo}`
                          : `Reply to ${agent.name}`
                        : canSend
                          ? `Reply to ${agent.name}. Its agents keep working`
                          : agent.status === "needs_feedback"
                            ? "Queue a reply for when its usage limit resets"
                          : p.working
                            ? "Queue a reply, or ⌥↵ to steer it in now"
                            : "Queue a reply for when it's done"
            }
          />
          {preview ? (
            <button
              className="btn btn-primary rd-steer-preview"
              // Keeps the box focused, so ⌥ stays held.
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => e.detail <= 1 && chord(true, false, false)}
              title={preview === LABEL.queue ? "Queue it for when the turn ends" : "What ⌥↵ does"}
            >
              {preview}
            </button>
          ) : agent.status === "running" && !p.atPrompt && !p.outgoing ? (
            <StopButton agent={agent} />
          ) : (
            <button
              className="btn btn-primary"
              disabled={!p.outgoing || !!blocked}
              // The second press of a double-click lands on Stop, once the
              // first has sent: it's ignored there (StopButton) and here.
              onClick={(e) => e.detail <= 1 && p.send(false)}
              title={blocked ?? sendTitle(state)}
            >
              {canSend || blocked ? "Send" : "Queue"}
            </button>
          )}
          {p.nextName && (
            <button
              className="link-btn rd-sendnext"
              onClick={() => (blocked ? p.goNext() : p.send(true))}
              title={`${p.outgoing && !blocked ? `${canSend ? "Send" : "Queue"} this, then open` : "Open"} ${p.nextName}, the next thread waiting on you (⌘↵)`}
            >
              {p.outgoing && !blocked ? (canSend ? "Send & next" : "Queue & next") : "Next"} <span className="rd-sendnext-name">→ {p.nextName}</span> <kbd>⌘↵</kbd>
            </button>
          )}
          <StripMenus agent={agent} context={p.context} box={box} blocked={!!blocked} />
        </>
      )}
    </div>
  );
}
