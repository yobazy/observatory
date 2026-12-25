// One card in Decisions (Inbox.tsx): a reply's decisions with their options
// and a box to answer in, or a choice a thread stopped on in its terminal.
import { flushSync } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { flash, useAppState } from "../nebula/store";
import { withSaid } from "../nebula/blockForm";
import { underWay } from "../nebula/answerOut";
import { keepWords, type Outgoing } from "../nebula/answerSend";
import { DECLINE } from "../nebula/replyAnswers";
import { keepPutAway, type Waiting } from "../nebula/decisions";
import { answerText, asksYou, isCard, readCard, suggested, typedAnswers, type Card } from "../nebula/replycard";
import { backLines, draftStale, dropStale, outgoing, outgoingLate, recommendedFor, staleIn, unanswered, unansweredLine, unmarked, withDraft, withPicks, type Answer } from "../nebula/inboxAnswers";
import { withPreselect } from "../nebula/confirmPick";
import type { Agent } from "../nebula/types";
import { CardReply, Md, Where, toHtml } from "./reader";
import { Asked, EarlierDecisions } from "./InboxCard";
import { QuickAnswer } from "./QuickAnswer";
import { SETTLE_MS } from "../nebula/decisionStep";
import { useGrow } from "./useGrow";
import { ItemHead, openByKey, openWaiting, type Keys } from "./InboxHead";
import { answered } from "./InboxMoving";
import { NotThere } from "./NotThere";
import "./inboxItem.css";

/** Keys a card takes for itself, so no option letter is picked by them alone. */
const ACTION_KEYS = new Set(["J", "K", "R", "E", "O", "L"]);

/** The keys go to "What should change?" on decision `n`, which `open` draws: at
 *  once, so the next letter typed is a word's and not one of Decisions' keys. */
const focusChange = (card: HTMLElement | null, n: number, open: () => void) => {
  flushSync(open);
  card?.querySelector<HTMLElement>(`[data-ask="${n}"] .rd-change-words`)?.focus();
};

/** Its thread moved on while you were typing: the card stays for your words. */
function HeldNote({ agent }: { agent: Agent }) {
  const kept = "What you picked and wrote is kept, and goes with its question if you send it.";
  const now = useAppState().agents[agent.id];
  return (
    <p className="inbox-held" role="status">
      {!now || now.archived
        ? "This thread has closed. Your words stay here until you move on."
        : now.status === "running"
          ? `Answered elsewhere, or it went on by itself: it's working again. ${kept}`
          : `It isn't waiting on this any more. ${kept}`}
    </p>
  );
}

export function InboxItem({
  keys,
  onFocus,
  waiting,
  project,
  branch,
  root,
  leaving,
  answer,
  onAnswer,
  checkFresh,
  onHeldBack,
  onMovedOn,
  claim,
  release,
  onSendAll,
  out,
  onDeliver,
  onSent,
  onGone,
}: {
  keys: Keys;
  onFocus: () => void;
  waiting: Waiting & { card: Card };
  project: string;
  branch: string;
  /** Its checkout, for the paths its reply names. */
  root: string;
  leaving: boolean;
  /** What you've picked and typed on it, kept by the list. */
  answer: Answer;
  onAnswer: (f: (a: Answer) => Answer) => void;
  /** Whether it can still go, by the thread read fresh (standing, inboxAnswers.ts). */
  checkFresh: (a: Answer) => Promise<number[] | "moved" | "words">;
  /** Those picks didn't go: drop them, and show the card as it is now. */
  onHeldBack: (stale: number[]) => void;
  /** Its thread went on first, so it didn't go: the card stays, saying so. */
  onMovedOn: () => void;
  /** Marks it on its way, false when it already is; `release` once it's gone or failed. */
  claim: () => boolean;
  release: () => void;
  /** ⇧↵ in its reply box: every card's answer, this one's too. */
  onSendAll: () => void;
  /** Its answer, while that's on its way or didn't arrive. */
  out: Outgoing | undefined;
  /** Send it. `late`: its thread has gone on, so it goes in these words. */
  onDeliver: (a: Answer, text: string, late?: string) => void;
  /** Let go of without an answer; `animate` when it should slide away rather than just go. */
  onSent: (animate: boolean) => void;
  /** Its slide away has ended. */
  onGone: () => void;
}) {
  const { agent, card, asked } = waiting;
  const { draft, back } = answer;
  // Picks made on a version of a decision that isn't up now don't count,
  // and their decisions are marked to pick again.
  const stale = staleIn(card, waiting.n, answer);
  const recommended = useMemo(() => suggested(card), [card]);
  const plain = useMemo(() => unmarked(card), [card]);
  // With "Preselect the recommended option" on, the reply's pick is picked
  // on each decision you haven't touched.
  const preselect = useAppState().prefs.preselectRecommended === true;
  const picks = withPreselect(stale.length ? dropStale(answer, stale).picks : answer.picks, recommended, preselect);
  const changed = [...new Set([...answer.changed, ...stale])];
  const [flashKey, setFlashKey] = useState(0);
  const setDraft = (draft: string) => onAnswer((a) => withDraft(a, card, waiting.n, draft));
  // Words begun on a card that isn't the one up now: kept, but no answer to
  // this one until you say so.
  const oldWords = draftStale(card, waiting.n, answer);
  const setPicks = (picks: Record<number, string>) => onAnswer((a) => withPicks(a, card, waiting.n, picks));
  const setBack = (f: (b: Answer["back"]) => Answer["back"]) => onAnswer((a) => ({ ...a, back: f(a.back) }));
  const [away, setAway] = useState<Set<number>>(new Set());
  const earlier = waiting.earlier.filter((d) => !away.has(d.entry));
  // A lead's questions are answered by letters only.
  const typed = oldWords ? { picks: {}, rest: draft } : typedAnswers(card, draft, !waiting.lead);
  const shown = { ...typed.picks, ...Object.fromEntries(Object.entries(picks).filter(([, l]) => l)) };
  const backSaid = backLines(earlier, answer);
  // Answers to earlier replies keep a paragraph of their own, as in the Read view.
  const text = outgoing(earlier, { ...answer, picks });
  // Answering only earlier replies sends the thread off with its latest
  // decisions unsaid, and it won't wait here for them again.
  const latestLeft = backSaid.length > 0 && card.asks.some((a) => a.options.length) && !answerText(picks, draft);
  const left = latestLeft ? [] : unanswered(card, earlier, { ...answer, picks }, !waiting.lead);
  const ghost = !draft && !answerText(picks, "") && !backSaid.length ? answerText(recommended, "") : "";
  const self = useRef<HTMLElement>(null);
  // Answered: the card fades where it stands, then leaves the list and the
  // next moves up (ListMotion); you stay here for the next one.
  const leave = () => onSent(!!self.current);
  // Held back: the card flashes and says which changed.
  const holdBack = (stale: number[]) => {
    onHeldBack(stale);
    setFlashKey((k) => k + 1);
    const which = stale.length === 1 ? `Decision ${stale[0]}` : `Decisions ${stale.join(", ")}`;
    flash(`${which} changed before your answer went. Here's the new version: pick again.`, 6000);
  };
  // Said once that the words are an earlier question's: sent again, a
  // moment later, they're meant for this one.
  const told = useRef<{ at: number; on: number | "next" | null }>({ at: 0, on: null });
  const askFirst = (says: string, on: number | "next") => {
    told.current = { at: Date.now(), on };
    flash(says, 6000);
  };
  const send = async () => {
    if (stale.length) return holdBack(stale);
    if (!text || leaving || (out && (underWay(out.phase) || out.phase === "queued")) || Date.now() - told.current.at < SETTLE_MS) return;
    if (oldWords && told.current.on !== waiting.n && told.current.on !== "next") return askFirst("You wrote this for an earlier question. Send again to answer this one with it.", waiting.n);
    if (!claim()) return;
    const mine = oldWords ? withDraft({ ...answer, picks }, card, waiting.n, draft, true) : { ...answer, picks };
    let gone = false;
    try {
      const changedNow = await checkFresh(mine);
      if (changedNow === "moved") {
        if (!keys.held) {
          onMovedOn();
          return flash(`${agent.name} moved on before your answer went. Send again to send it with its question.`, 6000);
        }
      } else if (changedNow === "words") {
        onHeldBack([]);
        setFlashKey((k) => k + 1);
        return askFirst("The question changed before your answer went. Read the new one, then send again.", "next");
      } else if (changedNow.length) return holdBack(changedNow);
      gone = true;
      const all = { ...answer, picks };
      onDeliver(keys.held ? all : mine, text, keys.held ? outgoingLate(card, earlier, all) : undefined);
    } finally {
      if (!gone) release();
    }
  };
  const pick = (n: number, letter: string) => {
    const fromBox = Object.keys(typed.picks).length > 0;
    const base = fromBox ? { ...typed.picks, ...picks } : picks;
    onAnswer((a) => withPicks(fromBox ? withDraft(a, card, waiting.n, typed.rest) : a, card, waiting.n, { ...base, [n]: base[n] === letter ? "" : letter }));
  };
  // A number, then a letter, picks that option: "2" "b". With one question
  // the letter alone does.
  const [chord, setChord] = useState<number | null>(null);
  useEffect(() => {
    if (!keys.focused) setChord(null);
  }, [keys.focused]);
  const box = useRef<HTMLTextAreaElement>(null);
  useGrow(box, draft);
  if (keys.focused)
    keys.handler.current = (e) => {
      const k = e.key;
      const asks = card.asks.filter((a) => a.options.length);
      if (k === "Enter") {
        // After a decision's number, Enter takes that decision's default;
        // on a card not started yet, every default. Else it sends.
        const ask = chord !== null ? asks.find((a) => a.n === chord) : undefined;
        setChord(null);
        if (ask) {
          if (recommended[ask.n] && picks[ask.n] !== recommended[ask.n]) pick(ask.n, recommended[ask.n]);
        } else if (!text && Object.keys(recommendedFor(card, { ...answer, picks })).length) setPicks(recommendedFor(card, { ...answer, picks }));
        else void send();
        return true;
      }
      if (/^[1-9]$/.test(k) && asks.some((a) => a.n === Number(k))) {
        setChord(Number(k));
        return true;
      }
      if (e.metaKey || !/^[a-z]$/i.test(k)) return false;
      const alone = asks.length === 1 && !asks[0].options.some((o) => ACTION_KEYS.has(o.letter)) ? asks[0] : undefined;
      const ask = chord !== null ? asks.find((a) => a.n === chord) : alone;
      const chorded = chord !== null;
      setChord(null);
      if (ask?.options.some((o) => o.letter === k.toUpperCase())) {
        pick(ask.n, k.toUpperCase());
        return true;
      }
      if (ask && k === "n") {
        // Not over words already there.
        focusChange(self.current, ask.n, () => (!picks[ask.n] || ask.options.some((o) => o.letter === picks[ask.n])) && pick(ask.n, DECLINE));
        return true;
      }
      // A letter after a number was meant for that decision, not an action.
      if (chorded) return true;
      if (k === "r" && Object.keys(recommended).length) setPicks(recommended);
      else if (k === "e") box.current?.focus();
      else if (k === "o") openByKey(waiting);
      else if (k === "l") keys.laterButton.current?.click();
      else return false;
      return true;
    };
  return (
    <article
      ref={self}
      data-key={`${waiting.agent.id}:${waiting.n}`}
      className={`inbox-item${leaving ? " is-leaving" : ""}${keys.focused ? " is-focus" : ""}${keys.later ? " is-later" : ""}`}
      inert={leaving}
      onFocusCapture={onFocus}
      onMouseDown={onFocus}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && leaving) onGone();
      }}
    >
      <ItemHead waiting={waiting} project={project} branch={branch} keys={keys} />
      {keys.held && <HeldNote agent={agent} />}
      {out && <NotThere out={out} onOpen={() => openWaiting(waiting)} />}
      {asked && <Asked text={asked} />}
      <Where.Provider value={{ from: agent.id, thread: `${agent.id}:${agent.session_id}`, root, prUrl: null, turnEndedAt: null }}>
        <CardReply home={{ id: `${agent.id}:${agent.session_id}:${waiting.n}`, said: null, box: draft, put: (b) => onAnswer((a) => withDraft(a, card, waiting.n, withSaid(a.draft, b))) }} card={plain} pair={null} compact from={agent.id} live sent={false} picks={shown} onPick={pick} onConfirm={() => void send()} changed={changed} flashKey={flashKey} />
      </Where.Provider>
      {earlier.length > 0 && (
        <EarlierDecisions
          agent={agent}
          earlier={earlier}
          open={!asksYou(card)}
          answering={backSaid.length}
          back={back}
          setBack={setBack}
          leaving={leaving}
          leave={leave}
          onPutAway={(entry) => {
            keepPutAway(agent.id, entry);
            setAway((x) => new Set(x).add(entry));
            // That was all it waited on: nothing left to answer here.
            if (earlier.length === 1 && !asksYou(card)) leave();
            setBack(({ [entry]: _, ...rest }) => rest);
          }}
        />
      )}
      {latestLeft && (
        <p className="inbox-hint" role="status">
          This answers the earlier replies only. Its latest decisions above go unanswered.
        </p>
      )}
      {keys.focused && chord !== null && (
        <p className="inbox-hint inbox-chord" role="status">
          Decision {chord}: now its letter
        </p>
      )}
      <div className="inbox-compose">
        {oldWords && (
          <p className="inbox-left is-old" role="status">
            {answer.wrote?.question ? `You wrote this for an earlier question: “${answer.wrote.question}”` : "You wrote this for an earlier reply"}
          </p>
        )}
        {!oldWords && left.length > 0 && (
          <p className="inbox-left" role="status">
            {unansweredLine(left)}
          </p>
        )}
        <textarea
          ref={box}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={ghost ? `${ghost}    Tab to use it` : `Reply to ${agent.name}`}
          aria-label={`Reply to ${agent.name}`}
          onKeyDown={(e) => {
            if (e.key === "Tab" && !e.shiftKey && ghost) {
              e.preventDefault();
              setPicks(recommended);
            } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (e.shiftKey) onSendAll();
              else void send();
            }
          }}
        />
        <button className="btn btn-primary" disabled={!text || (!!out && (underWay(out.phase) || out.phase === "queued"))} onClick={() => void send()}>
          {!out ? "Send" : underWay(out.phase) ? "Sending…" : out.phase === "queued" ? "Queued" : "Send again"}
        </button>
      </div>
    </article>
  );
}

/** A thread stopped on a choice in its terminal (a permission, a question):
 *  what it was doing, and the choice as buttons. Picking one answers the
 *  terminal; the thread then works on and leaves the list. */
export function PromptItem({
  waiting,
  project,
  branch,
  root,
  keys,
  onFocus,
  onAsk,
}: {
  waiting: Waiting;
  project: string;
  branch: string;
  root: string;
  keys: Keys;
  onFocus: () => void;
  /** What its terminal asks, when that changes ("" for no menu). */
  onAsk: (ask: string) => void;
}) {
  const { agent, asked, said } = waiting;
  const card = useMemo(() => (said ? readCard(said) : null), [said]);
  const self = useRef<HTMLElement>(null);
  // A choice's number picks it, as in the terminal.
  if (keys.focused)
    keys.handler.current = (e) => {
      if (/^[1-9]$/.test(e.key)) {
        const choice = [...(self.current?.querySelectorAll<HTMLButtonElement>(".qa-choice") ?? [])].find((b) => b.querySelector("kbd")?.textContent === e.key);
        choice?.click();
        return !!choice;
      }
      if (e.key === "o") openByKey(waiting);
      else if (e.key === "e" || e.key === "n") self.current?.querySelector<HTMLInputElement>(".qa-reply input")?.focus();
      else if (e.key === "l") keys.laterButton.current?.click();
      else return false;
      return true;
    };
  return (
    <article
      ref={self}
      data-key={`${agent.id}:p${agent.status_changed_at}`}
      className={`inbox-item${keys.focused ? " is-focus" : ""}${keys.later ? " is-later" : ""}`}
      onFocusCapture={onFocus}
      onMouseDown={onFocus}
    >
      <ItemHead waiting={waiting} project={project} branch={branch} keys={keys} />
      {asked && <Asked text={asked} />}
      {said && card && (
        <Where.Provider value={{ from: agent.id, root, prUrl: null, turnEndedAt: null }}>
          {isCard(card) && card.headline ? (
            <p className="inbox-said" dangerouslySetInnerHTML={{ __html: toHtml(card.headline, true) }} />
          ) : (
            <Md className="inbox-said" text={said} />
          )}
        </Where.Provider>
      )}
      <QuickAnswer agent={agent} onOpen={() => openWaiting(waiting)} onPicked={() => answered(waiting)} onAsk={onAsk} every={4000} instead onLost={(words) => keepWords(agent.id, words)} />
    </article>
  );
}
