import { useEffect, useLayoutEffect, useState } from "react";
import { answer, findQuestion, lastRows, looksLikePicker, readScreen, type Choice, type Question } from "../nebula/screen";
import { deliverPrompt } from "../nebula/actions";
import { AskDetail, AskPrompt, AskSteps } from "./AskDetail";
import { ChoiceText } from "./AskStrip";
import { looksLikeMenu } from "../nebula/limitGate";
import { enqueue } from "../nebula/queue";
import { flash } from "../nebula/store";
import { askedAs, choiceAs } from "../nebula/askWords";
import { askKey } from "../nebula/question";
import { declineCopy, declineOf } from "../nebula/approvals";
import { denyInWords, sendWords } from "../nebula/answerSend";
import { promptLeft } from "../nebula/promptLeft";
import { goToThread } from "../nebula/workspaceStore";
import { sayInstead, whoReads } from "./reader/Answered";
import type { Agent } from "../nebula/types";

const POLL_MS = 1_500;
/** What's typed at each prompt and not sent, kept while you look elsewhere:
 *  by thread and when it stopped, so it never waits on a later prompt. */
const unsent = new Map<string, string>();
/** Whether nothing could be read off a screen. */
const isBlank = (screen: string[]) => !lastRows(screen, 1).length;
/** By prompt, the reply that didn't show up: the same words again are another try at it. */
const tried = new Map<string, { text: string; on: string }>();
const promptOf = (a: Pick<Agent, "id" | "status_changed_at">) => `${a.id}:${a.status_changed_at}`;

/** Answer a waiting agent without opening its terminal: its numbered
 *  choices as buttons when it's showing some (a permission prompt), else
 *  the end of its screen and a line to reply on. */
export function QuickAnswer({
  agent,
  onOpen,
  onPicked,
  onAsk,
  every = POLL_MS,
  compact = false,
  instead = false,
}: {
  agent: Agent;
  onOpen: () => void;
  /** A choice went to its terminal. */
  onPicked?: () => void;
  /** Its screen has been read and asks something else than before: what, or
   *  "" with no choices to pick. */
  onAsk?: (ask: string) => void;
  /** How often to read its screen. */
  every?: number;
  /** One line: the question and its choices side by side, the screen
   *  behind Show screen (the Dispatch board's rows). */
  compact?: boolean;
  /** Under a permission's choices, a line to turn it down in your own words. */
  instead?: boolean;
}) {
  // undefined while the first read is out; null when there's no live
  // terminal to read.
  const [screen, setScreen] = useState<string[] | null | undefined>(undefined);
  const at = promptOf(agent);
  const [reply, setReplyNow] = useState(() => unsent.get(at) ?? "");
  const setReply = (text: string) => {
    unsent.set(at, text);
    setReplyNow(text);
  };
  const [busy, setBusy] = useState(false);
  /** The choice on its way, marked while it goes. */
  const [going, setGoing] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    // Each read waits for the last: a slow daemon mustn't pile them up.
    const read = async () => {
      const lines = document.hidden ? undefined : await readScreen(agent, undefined, { unwrap: compact }).catch(() => null);
      if (!live) return;
      if (lines !== undefined) setScreen(lines);
      t = setTimeout(read, every);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(t);
    };
    // Re-reading on every agent update would restart the poll each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.id, agent.alive]);

  /** An answer that didn't go, with a way to its thread: the notice may be
   *  all that's left of the question on screen. */
  const notGone = (e: unknown) => flash(e instanceof Error ? e.message : String(e), 8000, { label: "Open thread", run: () => goToThread(agent.id) });

  const pick = async (q: Question, c: Choice) => {
    setBusy(true);
    setGoing(c.key);
    try {
      await answer(agent, q, c, { unwrap: compact });
      if (c.typed) onOpen();
      else {
        // A box ticked or a step forward leaves it waiting on you still.
        if (!c.stays && !(await promptLeft(agent, q, { unwrap: compact }))) throw new Error(`${agent.name} still shows the question, so your pick may not have gone`);
        flash(`Answered ${agent.name}: ${c.label}`);
        if (!c.stays) onPicked?.();
      }
    } catch (e) {
      notGone(e);
    } finally {
      setTimeout(() => (setBusy(false), setGoing(null)), 800);
    }
  };

  /** Turn it down, then say what to do instead. */
  const denyWith = async (q: Question, c: Choice, words: string) => {
    setBusy(true);
    const deny = () => answer(agent, q, c, { unwrap: compact });
    const closed = async () => {
      if (!(await promptLeft(agent, q, { unwrap: compact }))) throw new Error(`${agent.name} still shows the question, so your words didn't go`);
      onPicked?.();
      setReply("");
    };
    try {
      await denyInWords(agent.id, words, async () => void (await deny()), closed, () => sayInstead(agent, words));
      flash(`Told ${agent.name} what to do instead`);
    } catch (e) {
      notGone(e);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const text = reply.trim();
    if (!text || busy) return;
    setBusy(true);
    // The box stays open for what you type next: closing it for the send
    // would hand those letters to the page.
    setReply("");
    try {
      // A menu may have come up since its screen was last read, and Return
      // would pick its highlighted row unseen.
      const now = await readScreen(agent, undefined, { unwrap: compact }).catch(() => null);
      // At its usage limit's menu, the queue holds it till there's room.
      if (now && looksLikeMenu(now)) {
        flash((await enqueue(agent, text, { stay: true })) === "sent" ? `Replied to ${agent.name}` : `Queued for ${agent.name}: sent when its usage limit resets`);
        return;
      }
      // Read as blank, or not at all: a prompt may be up that can't be seen.
      if (!now || isBlank(now)) throw new Error(`Couldn't read what ${agent.name} is asking, so your reply didn't go. Answer it in its terminal`);
      if (findQuestion(now) || looksLikePicker(now)) {
        setScreen(now);
        throw new Error(`${agent.name} is asking something else now, so your reply didn't go`);
      }
      const on = tried.get(at)?.text === text ? tried.get(at)!.on : crypto.randomUUID();
      tried.set(at, { text, on });
      await sendWords(agent.id, text, on, () => deliverPrompt(agent, text));
      tried.delete(at);
      flash(`Replied to ${agent.name}`);
    } catch (e) {
      const next = unsent.get(at);
      setReply(next ? `${text} ${next}` : text);
      notGone(e);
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

  // It waits on something, and none of it could be read: a reply's Enter
  // would answer a prompt you haven't seen.
  if (isBlank(screen))
    return (
      <div className={`qa${compact ? " qa-compact" : ""}`} role="group" aria-label={agent.name}>
        <p className="qa-muted">
          What it asks can't be read from here.{" "}
          <button className="link-btn" onClick={onOpen} title="A reply typed here could pick the highlighted choice, so answer in its terminal">
            Open it to answer
          </button>
        </p>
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
        {q.steps && <AskSteps steps={q.steps} />}
        {/* What it asks about, on one line: never a Yes said blind. */}
        {detail && (
          <p className="qa-detail" title={q.detail!.join("\n")}>
            {detail}
          </p>
        )}
        <div className="qa-line">
          {q.prompt && (
            <span className="qa-prompt" title={q.prompt}>
              {askedAs(q)}
            </span>
          )}
          <div className="qa-choices">
            {q.choices.map((c) => (
              <button
                key={c.key}
                className={`qa-choice${c.selected ? " is-current" : ""}${going === c.key ? " is-picked" : ""}`}
                disabled={busy}
                aria-pressed={c.checked}
                onClick={() => void pick(q, c)}
                title={c.note ? `${c.label}: ${c.note}` : c.label}
              >
                <ChoiceText choice={c} says={choiceAs(q, c)} />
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
        {q.steps && <AskSteps steps={q.steps} />}
        {/* What it asks about: the command, the file. */}
        {q.detail && <AskDetail q={q} agent={agent} />}
        <AskPrompt q={q} className="qa-prompt" />
        <div className="qa-choices">
          {q.choices.map((c) => (
            <button
              key={c.key}
              className={`qa-choice${c.selected ? " is-current" : ""}${going === c.key ? " is-picked" : ""}`}
              disabled={busy}
              aria-pressed={c.checked}
              onClick={() => void pick(q, c)}
              title={c.note ? `${c.label}: ${c.note}` : c.label}
            >
              <ChoiceText choice={c} says={choiceAs(q, c)} />
            </button>
          ))}
        </div>
        {instead && declineOf(q) && (
          <form
            className="qa-reply"
            onSubmit={(e) => {
              e.preventDefault();
              if (reply.trim() && !busy) void denyWith(q, declineOf(q)!.choice, reply.trim());
            }}
          >
            <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder={declineCopy(declineOf(q)!.plan, whoReads(agent)).placeholder} aria-label={declineCopy(declineOf(q)!.plan, whoReads(agent)).placeholder} />
            {reply.trim() && (
              <button className="btn btn-primary" type="submit" disabled={busy} title={`Picks “${declineOf(q)!.choice.label}”, then sends your words`}>
                {declineCopy(declineOf(q)!.plan, whoReads(agent)).button}
              </button>
            )}
          </form>
        )}
        {!q.detail && screenBox(lastRows(screen, 12))}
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
      <form
        className="qa-reply"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          placeholder="Reply…"
          aria-label={`Reply to ${agent.name}`}
          spellCheck={false}
        />
        <button className="btn btn-sm" type="submit" disabled={busy || !reply.trim()} title="Type this into its terminal and press Return">
          Send
        </button>
      </form>
      {compact && screenBox(lastRows(screen, 8))}
    </div>
  );
}
