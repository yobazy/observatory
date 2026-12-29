// One card in Decisions (Inbox.tsx): a reply's decisions with their options
// and a box to answer in, or a choice a thread stopped on in its terminal.
import { flushSync } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { answerable, besidePlace, firstPlace, nextPlace, placeHolds, type Place } from "../nebula/askSteps";
import { flash, useAppState } from "../nebula/store";
import { withSaid } from "../nebula/blockForm";
import { underWay } from "../nebula/answerOut";
import { type Outgoing } from "../nebula/answerSend";
import { DECLINE } from "../nebula/replyAnswers";
import { keepPutAway, type Waiting } from "../nebula/decisions";
import { answerText, asksYou, readCard, suggested, typedAnswers, type Card } from "../nebula/replycard";
import { backLines, draftStale, dropStale, outgoing, outgoingLate, recommendedFor, staleIn, unanswered, unansweredLine, unmarked, withDraft, withPicks, type Answer } from "../nebula/inboxAnswers";
import { carriedAnswer, carriedAsks, carriedCard, carriedId, carriedPicks, withCarried } from "../nebula/carriedAsks";
import { withPreselect } from "../nebula/confirmPick";
import type { Agent } from "../nebula/types";
import { Where } from "./reader";
import { BlockHomeContext } from "./blocks/context";
import { AskStage, Report } from "./AskStage";
import { Asked, CarriedFrom, EarlierDecisions, StillMatter } from "./InboxCard";
import { QuickAnswer } from "./QuickAnswer";
import { SETTLE_MS } from "../nebula/decisionStep";
import { useGrow } from "./useGrow";
import { ItemHead, openByKey, openWaiting, type Keys } from "./InboxHead";
import { answered } from "./InboxMoving";
import { NotThere } from "./NotThere";
import { useThreadColor } from "./DecisionDeck";
import { useExit, type ExitSpec } from "./useExit";
import { reducedMotion } from "../nebula/reducedMotion";
import "./inboxItem.css";

/** Keys a card takes for itself, so no option letter is picked by them alone. */
const ACTION_KEYS = new Set(["J", "K", "R", "E", "O", "L"]);

/** The keys go to "What should change?" on decision `n`, which `open` draws: at
 *  once, so the next letter typed is a word's and not one of Decisions' keys. */
const focusChange = (card: HTMLElement | null, n: number, open: () => void) => {
  flushSync(open);
  card?.querySelector<HTMLElement>(`[data-ask="${n}"] .rd-change-words`)?.focus();
};
/** A pick is seen to land before the next question comes. */
const SEEN_MS = 200;
/** Just after, the same key pressed again was meant for the one before. */
const AGAIN_MS = 450;
/** How long a question's number waits for its letter. */
const CHORD_MS = 1_500;

/** With questions still to go. */
const sendNow = (n: number) => (n > 1 ? `Send ${n} answers` : "Send 1 answer");
const sendLabel = (n: number) => (n > 1 ? `Send ${n} answers` : "Send");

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
  const [away, setAway] = useState<Set<number>>(new Set());
  const earlier = useMemo(() => waiting.earlier.filter((d) => !away.has(d.entry)), [waiting.earlier, away]);
  // Its latest reply asks nothing: what earlier ones left open is the card's questions.
  const carried = useMemo(() => carriedAsks(card, earlier), [card, earlier]);
  const plain = useMemo(() => (carried ? carriedCard(card, carried) : unmarked(card)), [card, carried]);
  const recommended = useMemo(() => suggested(carried ? plain : card), [card, carried, plain]);
  // With "Preselect the recommended option" on, the reply's pick is picked
  // on each decision you haven't touched.
  const preselect = useAppState().prefs.preselectRecommended === true;
  const picks = withPreselect(stale.length ? dropStale(answer, stale).picks : answer.picks, carried ? {} : recommended, preselect);
  const changed = [...new Set([...answer.changed, ...stale])];
  const [flashKey, setFlashKey] = useState(0);
  const setDraft = (draft: string) => onAnswer((a) => withDraft(a, card, waiting.n, draft));
  // Words begun on a card that isn't the one up now: kept, but no answer to
  // this one until you say so.
  const oldWords = draftStale(card, waiting.n, answer);
  const setPicks = (picks: Record<number, string>) => onAnswer((a) => withPicks(a, card, waiting.n, picks));
  const setBack = (f: (b: Answer["back"]) => Answer["back"]) => onAnswer((a) => ({ ...a, back: f(a.back) }));
  // A lead's questions are answered by letters only.
  const typed = oldWords ? { picks: {}, rest: draft } : typedAnswers(carried ? plain : card, draft, !waiting.lead);
  const shown: Record<number, string> = { ...typed.picks, ...Object.fromEntries(Object.entries(picks).filter(([, l]) => l)), ...(carried && carriedPicks(carried, back)) };
  // What goes: picks typed for carried questions are said against their replies.
  const given = carriedAnswer(card, waiting.n, earlier, answer);
  const backSaid = backLines(earlier, given);
  // Answers to earlier replies keep a paragraph of their own, as in the Read view.
  const text = outgoing(earlier, { ...given, picks });
  // Answering only earlier replies sends the thread off with its latest
  // decisions unsaid, and it won't wait here for them again.
  const latestLeft = backSaid.length > 0 && card.asks.some((a) => a.options.length) && !answerText(picks, draft);
  const left = latestLeft ? [] : unanswered(card, earlier, { ...answer, picks }, !waiting.lead);
  const ghost = !draft && !answerText(picks, "") && !backSaid.length ? answerText(recommended, "") : "";
  const self = useRef<HTMLElement>(null);
  const color = useThreadColor(agent.id);
  // Answered: the card is thrown clear of the next one, which was under it
  // (decisionDeck.css), then leaves the list; you stay here for that one.
  const leave = () => onSent(!!self.current);
  // Held back: the card flashes and says which changed.
  const holdBack = (stale: number[]) => {
    onHeldBack(stale);
    setFlashKey((k) => k + 1);
    if (several && asks.some((x) => x.n === stale[0])) goPlace(stale[0]);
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
    const mine = oldWords ? withDraft({ ...answer, picks }, card, waiting.n, draft, true) : { ...given, picks };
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
      const all = { ...given, picks };
      onDeliver(keys.held ? all : mine, text, keys.held ? outgoingLate(card, earlier, all) : undefined);
    } finally {
      if (!gone) release();
    }
  };
  // One question at a time (askSteps.ts); another card of its thread's starts over.
  const asks = useMemo(() => answerable(plain), [plain]);
  const several = asks.length > 1;
  // Carried ones are numbered again as replies are put away, so the one up is
  // held by which it is: a key mustn't answer another that took its number.
  const idAt = (at: Place) => (carried && at !== "review" ? carriedId(carried[at - 1]) : null);
  const spotOn = (at: Place, way: "" | "fwd" | "back") => ({ n: waiting.n, at, way, id: idAt(at) });
  const [spot, setSpot] = useState(() => spotOn(firstPlace(asks, shown), ""));
  const holds = spot.n === waiting.n && placeHolds(asks, spot.at) && spot.id === idAt(spot.at);
  const moved = !holds && spot.n === waiting.n && spot.id ? carried?.find((c) => carriedId(c) === spot.id)?.ask.n : undefined;
  const here = holds ? spot : spotOn(moved ?? firstPlace(asks, shown), moved ? "" : "fwd");
  // A number goes to its question, and the letter after it is that one's even
  // when alone it would be an action: "2" "l".
  const chord = useRef<{ n: number; at: number } | null>(null);
  if (here !== spot) {
    setSpot(here);
    // Numbered again: a number pressed before was another's.
    chord.current = null;
  }
  const heading = useRef<HTMLHeadingElement>(null);
  const showEarlier = () => {
    const fold = self.current?.querySelector<HTMLDetailsElement>(".inbox-earlier");
    if (!fold) return;
    fold.open = true;
    fold.scrollIntoView({ block: "start" });
    fold.querySelector("summary")?.focus({ preventScroll: true });
  };
  const putAway = (entry: number) => {
    keepPutAway(agent.id, entry);
    setAway((x) => new Set(x).add(entry));
    // That was all it waited on: nothing left to answer here.
    if (earlier.length === 1 && !asksYou(card)) leave();
    setBack(({ [entry]: _, ...rest }) => rest);
  };
  const came = useRef(0);
  const picked = useRef(0);
  const soon = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(soon.current), []);
  const order = (p: Place) => (p === "review" ? Infinity : asks.findIndex((x) => x.n === p));
  const goPlace = (at: Place) => {
    window.clearTimeout(soon.current);
    chord.current = null;
    if (at === here.at) return;
    // The keys were on something that goes, or on Next or Skip, which Enter
    // would press again: they're on the question that comes.
    const on = document.activeElement;
    const had = !!heading.current?.parentElement?.contains(on) || (on instanceof HTMLButtonElement && !!on.closest(".inbox-compose") && !!self.current?.contains(on));
    flushSync(() => setSpot(spotOn(at, order(at) > order(here.at) ? "fwd" : "back")));
    // From when it's up: a second click made while it was being drawn is for the one before.
    came.current = Date.now();
    if (had) heading.current?.focus({ preventScroll: true });
  };
  /** On from a question once it has an answer, after a moment to see it. */
  const goOn = (n: number, now: Record<number, string>) => {
    if (!several) return;
    window.clearTimeout(soon.current);
    soon.current = window.setTimeout(() => goPlace(nextPlace(asks, now, n)), SEEN_MS);
  };
  // Until you've been through a card's questions, on to the next one; then Send.
  const goesOn = several && here.at !== "review" && !draft.trim() && !out;
  // Answering in your own words has the one text box; the note's would compete.
  const up = asks.find((x) => x.n === here.at);
  const inOwnWords = !!up && !draft && (!!up.own || (!!shown[up.n] && !up.options.some((o) => o.letter === shown[up.n])));
  const forward = () => (goesOn && here.at !== "review" ? goPlace(nextPlace(asks, shown, here.at)) : void send());
  const takeAll = (all: Record<number, string>) => {
    if (carried) setBack((b) => withCarried(b, carried, all));
    else setPicks({ ...picks, ...all });
    if (several) goPlace(firstPlace(asks, { ...shown, ...all }));
  };
  const pick = (n: number, letter: string) => {
    // Taken back, it stays on this question.
    window.clearTimeout(soon.current);
    chord.current = null;
    picked.current = Date.now();
    const fromBox = Object.keys(typed.picks).length > 0;
    const base = carried ? shown : fromBox ? { ...typed.picks, ...picks } : picks;
    if (carried)
      onAnswer((a) => {
        const now = carriedAnswer(card, waiting.n, earlier, a);
        return { ...now, back: withCarried(now.back, carried, { [n]: base[n] === letter ? "" : letter }) };
      });
    else onAnswer((a) => withPicks(fromBox ? withDraft(a, card, waiting.n, typed.rest) : a, card, waiting.n, { ...base, [n]: base[n] === letter ? "" : letter }));
    if (base[n] !== letter && asks.find((x) => x.n === n)?.options.some((o) => o.letter === letter)) goOn(n, { ...shown, [n]: letter });
  };
  const box = useRef<HTMLTextAreaElement>(null);
  useGrow(box, draft);
  if (keys.focused)
    keys.handler.current = (e) => {
      const k = e.key;
      const now = Date.now();
      const after = chord.current && now - chord.current.at < CHORD_MS ? chord.current.n : null;
      if (now - came.current < AGAIN_MS && !/^\d$|^Arrow/.test(k) && after === null) return true;
      if (k === "Enter") {
        // After a decision's number, Enter takes that decision's default;
        // on a card not started yet, every default. Else it goes on, or sends.
        const ask = after !== null ? asks.find((a) => a.n === after) : undefined;
        chord.current = null;
        const all = carried ? (backSaid.length ? {} : recommended) : recommendedFor(card, { ...answer, picks });
        if (ask) {
          if (recommended[ask.n] && shown[ask.n] !== recommended[ask.n]) pick(ask.n, recommended[ask.n]);
        } else if (!text && Object.keys(all).length) takeAll(all);
        else forward();
        return true;
      }
      if (k === "ArrowLeft" || k === "ArrowRight") {
        const to = besidePlace(asks, here.at, k === "ArrowRight" ? 1 : -1);
        if (to !== null) goPlace(to);
        return true;
      }
      if (/^[1-9]$/.test(k) && asks.some((a) => a.n === Number(k))) {
        goPlace(Number(k));
        chord.current = { n: Number(k), at: now };
        return true;
      }
      if (e.metaKey || !/^[a-z]$/i.test(k)) return false;
      // The question on screen takes a letter alone, unless that would hide an action's.
      const alone = up && !up.options.some((o) => ACTION_KEYS.has(o.letter)) ? up : undefined;
      const ask = after !== null ? asks.find((a) => a.n === after) : alone;
      chord.current = null;
      if (ask?.options.some((o) => o.letter === k.toUpperCase())) {
        // Pressed twice, it isn't taken back.
        if (shown[ask.n] !== k.toUpperCase() || now - picked.current > AGAIN_MS) pick(ask.n, k.toUpperCase());
        return true;
      }
      if (ask?.own && k === "n") {
        self.current?.querySelector<HTMLElement>(".rd-own")?.focus();
        return true;
      }
      if (ask?.options.length && k === "n") {
        window.clearTimeout(soon.current);
        // Not over words already there.
        focusChange(self.current, ask.n, () => (!shown[ask.n] || ask.options.some((o) => o.letter === shown[ask.n])) && pick(ask.n, DECLINE));
        return true;
      }
      if (k === "r" && Object.keys(recommended).length) {
        // Never over an answer you can't see, nor your own words.
        const open = Object.entries(recommended).filter(([n]) => !shown[+n] || (+n === here.at && shown[+n].length === 1));
        if (open.length) takeAll(Object.fromEntries(open));
      } else if (k === "e") (box.current ?? self.current?.querySelector<HTMLElement>(".rd-own, .rd-change-words"))?.focus();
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
      style={color}
      inert={leaving}
      onFocusCapture={onFocus}
      onMouseDown={onFocus}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && leaving) onGone();
      }}
    >
      <ItemHead waiting={waiting} project={project} branch={branch} keys={keys} more={asksYou(card) ? earlier.reduce((k, d) => k + d.asks.length, 0) : 0} onMore={showEarlier} />
      {keys.held && <HeldNote agent={agent} />}
      {several && (
        <p className="sr-only" aria-live="polite">
          {here.at === "review" ? "All your answers" : `Question ${order(here.at) + 1} of ${asks.length}`}
        </p>
      )}
      {out && <NotThere out={out} onOpen={() => openWaiting(waiting)} />}
      <Where.Provider value={{ from: agent.id, thread: `${agent.id}:${agent.session_id}`, root, prUrl: null, turnEndedAt: null }}>
        <BlockHomeContext.Provider value={{ id: `${agent.id}:${agent.session_id}:${waiting.n}`, from: agent.id, live: true, asks: card.asks, picks: shown, pick, said: null, box: draft, put: (b) => onAnswer((a) => withDraft(a, card, waiting.n, withSaid(a.draft, b))) }}>
          <AskStage key={`${waiting.n}:${here.id ?? here.at}`} card={plain} from={agent.id} asks={asks} at={here.at} way={here.way} picks={shown} onPick={pick} onConfirm={forward} onKept={(n) => goOn(n, shown)} onPlace={goPlace} changed={changed} flashKey={flashKey} heading={heading} about={up && carried && <CarriedFrom on={carried[up.n - 1]} onPutAway={putAway} />} />
          {latestLeft && (
            <p className="inbox-hint" role="status">
              This answers the earlier replies only. Its latest decisions above go unanswered.
            </p>
          )}
          <div className="inbox-compose">
            {oldWords && (
              <p className="inbox-left is-old" role="status">
                {answer.wrote?.question ? `You wrote this for an earlier question: “${answer.wrote.question}”` : "You wrote this for an earlier reply"}
              </p>
            )}
            {!oldWords && !goesOn && left.length > 0 && (
              <p className="inbox-left" role="status">
                {unansweredLine(left)}
              </p>
            )}
            {!inOwnWords && (
              <textarea
                ref={box}
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={ghost ? (several ? "Write back, or Tab for what it recommends" : `Write back, or Tab for ${ghost.replace(/^\d+ /, "")}`) : "Add a note"}
                aria-label={`Reply to ${agent.name}`}
                onKeyDown={(e) => {
                  if (e.key === "Tab" && !e.shiftKey && ghost) {
                    e.preventDefault();
                    takeAll(recommended);
                  } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (e.shiftKey) onSendAll();
                    else void send();
                  }
                }}
              />
            )}
            {goesOn && !shown[here.at as number] && (
              <button className="link-btn" onClick={forward} title="Leave this one for now (→)">
                Skip
              </button>
            )}
            {/* Each is a question of its own, so one answer can go without the rest. */}
            {goesOn && carried && text && (
              <button className="link-btn" onClick={() => void send()} title="Send what you've answered. The rest stay open">
                {sendNow(asks.filter((x) => shown[x.n]).length)}
              </button>
            )}
            {goesOn ? (
              <button key="next" className="btn btn-primary" disabled={!shown[here.at as number]} onClick={forward} title="On to the next question (↵)">
                Next
              </button>
            ) : (
              <button key="send" className="btn btn-primary" disabled={!text || (!!out && (underWay(out.phase) || out.phase === "queued"))} onClick={() => Date.now() - came.current > AGAIN_MS && void send()}>
                {!out ? (several && here.at === "review" ? sendLabel(asks.filter((x) => shown[x.n]).length) : "Send") : underWay(out.phase) ? "Sending…" : out.phase === "queued" ? "Queued" : "Send again"}
              </button>
            )}
          </div>
          {carried && <StillMatter agent={agent} disabled={leaving} leave={leave} />}
          {!carried && earlier.length > 0 && (
            <EarlierDecisions
              agent={agent}
              earlier={earlier}
              answering={earlier.filter((d) => Object.values(back[d.entry] ?? {}).some(Boolean)).length}
              back={back}
              setBack={setBack}
              leaving={leaving}
              leave={leave}
              onPutAway={putAway}
            />
          )}
          <Report card={carried ? unmarked(card) : plain} from={agent.id} beside={!!carried}>
            {asked && <Asked text={asked} />}
          </Report>
        </BlockHomeContext.Provider>
      </Where.Provider>
    </article>
  );
}

/** An answered prompt goes as an answered card does (decisionDeck.css). */
const AWAY = "translate(calc(-60% - 50cqw), -4%) rotate(-8deg)";
const THROWN: ExitSpec = {
  ms: "ui",
  parts: [{ to: { opacity: 0, transform: AWAY } }],
  // Whole as it goes, so its words don't show through onto the next one's.
  partsAt: () => [{ to: reducedMotion() ? { opacity: 0 } : { transform: AWAY } }],
};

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
  const color = useThreadColor(agent.id);
  // Its thread decides when it goes, so a copy is what's thrown; not when
  // it asked something else after, nor when you only moved on.
  const picked = useRef(false);
  const asking = useRef("");
  useExit(self, `decision:${agent.id}:${agent.status_changed_at}`, { ...THROWN, skip: () => !picked.current });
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
      style={color}
      onFocusCapture={onFocus}
      onMouseDown={onFocus}
    >
      <ItemHead waiting={waiting} project={project} branch={branch} keys={keys} />
      <QuickAnswer
        agent={agent}
        onOpen={() => openWaiting(waiting)}
        onPicked={() => ((picked.current = true), answered(waiting))}
        onAsk={(ask) => {
          if (ask && ask !== asking.current) picked.current = false;
          asking.current = ask;
          onAsk(ask);
        }}
        every={4000}
        instead
      />
      {card && (
        <Where.Provider value={{ from: agent.id, root, prUrl: null, turnEndedAt: null }}>
          <Report card={card} from={agent.id} prompt>
            {asked && <Asked text={asked} />}
          </Report>
        </Where.Provider>
      )}
    </article>
  );
}
