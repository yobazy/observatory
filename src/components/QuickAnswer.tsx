import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { answer, findQuestion, lastRows, looksLikePicker, readScreen, type Choice, type Question } from "../nebula/screen";
import { deliverPrompt } from "../nebula/actions";
import { AskDetail } from "./AskDetail";
import { ChoiceText } from "./AskStrip";
import { flash, getState, useAppState } from "../nebula/store";
import { NO_REPLY, onEnter, putBack, replyStale, shownFor, typedOn, UNTOLD, type KeptReply } from "../nebula/keptReply";
import { askKey } from "../nebula/question";
import type { Agent } from "../nebula/types";
import { useKept } from "./useKept";

const POLL_MS = 1_500;
/** While a new question is still to be drawn. */
const SOON_MS = 350;

/** Answer a waiting agent without opening its terminal: its numbered
 *  choices as buttons when it's showing some (a permission prompt), else
 *  the end of its screen and a line to reply on. */
export function QuickAnswer({
  agent,
  onOpen,
  onPicked,
  onAsk,
  onReply,
  every = POLL_MS,
  compact = false,
}: {
  agent: Agent;
  onOpen: () => void;
  /** A choice went to its terminal. */
  onPicked?: () => void;
  /** Its screen has been read and asks something else than before: what, or
   *  "" with no choices to pick. */
  onAsk?: (ask: string) => void;
  /** A typed reply is on its way to its terminal; false when it couldn't go. */
  onReply?: (going: boolean) => void;
  /** How often to read its screen. */
  every?: number;
  /** One line: the question and its choices side by side, the screen
   *  behind Show screen (the Dispatch board's rows). */
  compact?: boolean;
}) {
  // undefined while the first read is out; null when there's no live
  // terminal to read.
  const [read, setRead] = useState<{ lines: string[] | null; on: number | null } | undefined>(undefined);
  const screen = read?.lines;
  // Half written, it waits for you: the card can go, or change, under it.
  const [reply, setReply] = useKept<KeptReply>(`quick.reply.${agent.id}`, NO_REPLY);
  // Which question is up, from the thread itself: a card held for your words
  // still has the thread as it was.
  const asking = (useAppState().agents[agent.id] ?? agent).status_changed_at;
  const askingNow = () => (getState().agents[agent.id] ?? agent).status_changed_at;
  // The one on show: behind `asking` until the terminal has drawn it, and
  // words begun meanwhile were begun for what you could see.
  const shown = read ? read.on : asking;
  const old = replyStale(reply, asking);
  const told = useRef(UNTOLD);
  const [busy, setBusy] = useState(false);

  const makeOld = () => {
    told.current = UNTOLD;
    setReply((r) => (r.text && r.on !== null ? { ...r, on: null } : r));
  };

  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    // Each read waits for the last: a slow daemon mustn't pile them up.
    const look = async () => {
      const question = shownFor(`${agent.id}:${compact}`);
      const began = Date.now();
      question.asks(askingNow(), began);
      const lines = document.hidden ? undefined : await readScreen(agent, undefined, { unwrap: compact }).catch(() => null);
      if (!live) return;
      if (lines && question.saw(lines, began)) makeOld();
      if (lines !== undefined) setRead({ lines, on: question.on });
      t = setTimeout(look, lines && question.pending ? SOON_MS : every);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(t);
    };
    // Re-reading on every agent update would restart the poll each time; a
    // new prompt (its status moved) is read at once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.id, agent.alive, asking]);

  const pick = async (q: Question, c: Choice) => {
    setBusy(true);
    try {
      await answer(agent, q, c, { unwrap: compact });
      if (c.typed) onOpen();
      else {
        flash(`Answered ${agent.name}: ${c.label}`);
        // A box ticked or a step forward leaves it waiting on you still.
        if (!c.stays) onPicked?.();
      }
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e));
    } finally {
      setTimeout(() => setBusy(false), 800);
    }
  };

  const send = async () => {
    if (busy) return;
    const does = onEnter(reply, asking, told.current, Date.now());
    if (does === "ask") {
      // Said of the question on show: one still to be drawn is asked about too.
      told.current = { at: Date.now(), on: shown };
      flash(shown === asking ? "You wrote this for an earlier question. Send again to answer this one with it." : `${agent.name} is asking something else now. Read it, then send again.`, 6000);
    }
    if (does !== "send") return;
    const text = reply.text.trim();
    // Sent again after being told, they're this question's now.
    let mine: KeptReply = { text, on: asking };
    setBusy(true);
    // The box stays open for what you type next: closing it for the send
    // would hand those letters to the page.
    setReply(NO_REPLY);
    try {
      // A menu may have come up since its screen was last read, and Return
      // would pick its highlighted row unseen.
      const now = await readScreen(agent, undefined, { unwrap: compact }).catch(() => null);
      if (now && (findQuestion(now) || looksLikePicker(now))) {
        setRead({ lines: now, on: shown });
        mine = { text, on: null };
        throw new Error(`${agent.name} is asking something else now, so your reply didn't go`);
      }
      if (askingNow() !== asking) {
        told.current = { at: Date.now(), on: shown };
        throw new Error(`${agent.name} moved on before your reply went. Read what it says now, then send again.`);
      }
      onReply?.(true);
      await deliverPrompt(agent, text);
      flash(`Replied to ${agent.name}`);
    } catch (e) {
      onReply?.(false);
      setReply((next) => putBack(mine, next));
      flash(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const q = screen ? findQuestion(screen) : null;
  const ask = screen ? (q ? askKey(q) : "") : null;
  useLayoutEffect(() => {
    if (ask !== null) onAsk?.(ask);
    // Only when what it asks changes, not for a new callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);
  // A menu came up over the words: whatever is asked in words after it is
  // another question, even where the thread never stopped waiting between.
  const menu = !!screen && (!!q || looksLikePicker(screen));
  useEffect(() => {
    if (menu) makeOld();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu]);

  if (screen === undefined) return <div className="qa qa-muted">Reading its screen…</div>;
  if (screen === null)
    return (
      <div className="qa qa-muted">
        Its terminal isn't running.{" "}
        <button className="link-btn" onClick={onOpen} title="Open the session, to start its terminal again">
          Open it
        </button>
      </div>
    );

  const screenBox = (lines: string[]) => (
    <details className="qa-screen">
      <summary>Show screen</summary>
      <pre className="qa-tail">{lines.join("\n")}</pre>
    </details>
  );
  if (q && compact) {
    // Its paragraphs on one line, a dot between them. (Rows come trimmed,
    // so a word the terminal wrapped can't be told from two words.)
    const detail = q.detail
      ?.join("\n")
      .split(/\n\s*\n/)
      .map((block) => block.split("\n").join(" ").trim())
      .filter(Boolean)
      .join(" · ");
    return (
      <div className="qa qa-compact" role="group" aria-label={`Answer ${agent.name}`}>
        {/* What it asks about, on one line: never a Yes said blind. */}
        {detail && (
          <p className="qa-detail" title={q.detail!.join("\n")}>
            {detail}
          </p>
        )}
        <div className="qa-line">
          {q.prompt && (
            <span className="qa-prompt" title={q.prompt}>
              {q.prompt}
            </span>
          )}
          <div className="qa-choices">
            {q.choices.map((c) => (
              <button
                key={c.key}
                className={`qa-choice${c.selected ? " is-current" : ""}`}
                disabled={busy}
                aria-pressed={c.checked}
                onClick={() => void pick(q, c)}
                title={c.note ? `${c.label}: ${c.note}` : c.label}
              >
                <ChoiceText choice={c} />
              </button>
            ))}
          </div>
        </div>
        {screenBox(lastRows(screen, 12))}
      </div>
    );
  }
  if (q) {
    return (
      <div className="qa" role="group" aria-label={`Answer ${agent.name}`}>
        {/* What it asks about: the command, the file. */}
        {q.detail && <AskDetail detail={q.detail} />}
        {q.prompt && <p className="qa-prompt">{q.prompt}</p>}
        <div className="qa-choices">
          {q.choices.map((c) => (
            <button
              key={c.key}
              className={`qa-choice${c.selected ? " is-current" : ""}`}
              disabled={busy}
              aria-pressed={c.checked}
              onClick={() => void pick(q, c)}
              title={c.note ? `${c.label}: ${c.note}` : c.label}
            >
              <ChoiceText choice={c} />
            </button>
          ))}
        </div>
      </div>
    );
  }

  // A picker that couldn't be read: a typed reply's Enter would pick
  // whatever row is current, so send you to the terminal instead.
  if (looksLikePicker(screen) && compact)
    return (
      <div className="qa qa-compact" role="group" aria-label={agent.name}>
        <p className="qa-muted">
          It's showing a menu this can't read.{" "}
          <button className="link-btn" onClick={onOpen} title="A reply typed here could pick the highlighted choice, so answer in its terminal">
            Open it to answer
          </button>
        </p>
        {screenBox(lastRows(screen, 8))}
      </div>
    );
  if (looksLikePicker(screen))
    return (
      <div className="qa" role="group" aria-label={agent.name}>
        <pre className="qa-tail">{lastRows(screen, 5).join("\n")}</pre>
        <p className="qa-muted">
          It's showing a menu this can't read.{" "}
          <button className="link-btn" onClick={onOpen} title="A reply typed here could pick the highlighted choice, so answer in its terminal">
            Open it to answer
          </button>
        </p>
      </div>
    );

  return (
    <div className={`qa${compact ? " qa-compact" : ""}`} role="group" aria-label={`Reply to ${agent.name}`}>
      {!compact && <pre className="qa-tail">{lastRows(screen, 5).join("\n")}</pre>}
      {old && (
        <p className="qa-old" role="status">
          You wrote this for an earlier question
        </p>
      )}
      <form
        className="qa-reply"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          value={reply.text}
          onChange={(e) => setReply((r) => typedOn(r, e.target.value, shown))}
          placeholder="Reply…"
          aria-label={`Reply to ${agent.name}`}
          spellCheck={false}
        />
        <button className="btn btn-sm" type="submit" disabled={busy || !reply.text.trim()} title="Type this into its terminal and press Return">
          Send
        </button>
      </form>
      {compact && screenBox(lastRows(screen, 8))}
    </div>
  );
}
