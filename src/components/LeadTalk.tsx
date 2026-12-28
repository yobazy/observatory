// The chat with the top lead ("All projects"), and with the assistant (S97):
// your messages on the right, its replies on the left in its colour, its
// face (S30) beside the first of each run, and what the app or another thread
// said to it as small lines. A reply is set as the Read view sets one, its
// decisions stay open until you answer or put them away (topTalk.ts), and
// what you send shows at once: on its way, or queued with a way to take it
// back.
import { ChatTools } from "./ChatTools";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { systemRows, withSystemRows } from "../nebula/assistant";
import { restartAssistant } from "../nebula/assistantSync";
import { isOpening } from "../nebula/chatAside";
import { commandOf } from "../nebula/command";
import { useSends } from "../nebula/talkSends";
import { draftFor, filesFor, withoutToken } from "../nebula/drafts";
import { keptPicks } from "../nebula/keptPicks";
import { holdLines } from "../nebula/leadBook";
import { chatThread, markLeadSeen, noteReply, openLeadTerminal } from "../nebula/leadCalls";
import type { LeadEntry } from "../nebula/leadChat";
import { copyingBlock } from "../nebula/sendFiles";
import { sayToLead } from "../nebula/leadDeskActions";
import { goPlainly } from "../nebula/appMove";
import { PlaceButton } from "./PlaceButton";
import { useDeskRecord } from "../nebula/leadDeskStore";
import { splitHeld } from "../nebula/leadWake";
import { MISSING, pastesBlock, withPastes } from "../nebula/pastes";
import { chatItems, leadActivity, liveReply, readsScreen, runStarts, splitAsks } from "../nebula/projectChat";
import { putAwayIn } from "../nebula/putAway";
import { moveInQueue, unqueue, type Queued } from "../nebula/queue";
import { reducedMotion } from "../nebula/reducedMotion";
import { answersIn, answerText, readCard, typedAnswers } from "../nebula/replycard";
import { answersGiven, offersOwn, quoteOf } from "../nebula/openDecisions";
import { readerAnswer } from "../nebula/resolvedDecisions";
import { recordResolved } from "../nebula/resolvedStore";
import { startedHere } from "../nebula/startedHere";
import { flash, getState, useAppState } from "../nebula/store";
import { talkRows } from "../nebula/talkRows";
import { acrossCards, backLines, inYourWords, notLanded, openCount, questionsIn, pickBack, replyIn, saidShort, sayHint, standingIn, takeLines, talkOf, withSends, yourPicks, type Back, type OnItsWay } from "../nebula/topTalk";
import type { Agent } from "../nebula/types";
import { contextAsked, contextLine } from "../nebula/moreContext";
import { turnedDown, turnedDownWords } from "../nebula/turnDown";
import { ChatLine, dayLabels, SAID, type ReplyBits } from "./ChatLines";
import { tintVars, type AvatarStatus } from "./LeadAvatar";
import { LeadHead, LeadPrompt } from "./LeadHead";
import { TalkHello } from "./TalkHello";
import { TalkBody, TalkLatest, TalkSteps, Typing, useDots } from "./TalkParts";
import { TalkSide } from "./TalkSide";
import { ThreadTabs } from "./ThreadTabs";
import { NO_TAPS, OfflineCard, OpenDecisions, PasteChips, ReadError, ReplyBox, SentBody, useDecisions, useDraft, usePasteBox, useSendGate, useTranscriptRead, Where } from "./reader";
import { Attached } from "./ReaderAttach";
import { StopButton } from "./ReaderArrival";
import { useChanging } from "./useChanging";
import { useCarried } from "./useCarried";
import { useInView } from "./useInView";
import { useScreenAsk } from "./useScreenAsk";
import { useTalkFold } from "./useTalkFold";
import { useTalkFollow } from "./useTalkFollow";

import "./leadTalk.css";

/** Each thread's sends one after another, in the order you made them. */
const lines = new Map<string, Promise<unknown>>();
/** Picks on earlier replies you haven't sent, kept while you look elsewhere. */
const backs = keptPicks<Back>("observatory.picks.earlier", (b) => !Object.values(b).some((x) => Object.keys(x).length));
function inOrder<T>(thread: string, go: () => Promise<T>): Promise<T> {
  const next = (lines.get(thread) ?? Promise.resolve()).then(go, go);
  lines.set(thread, next);
  return next;
}

/** The queued message each chat is changing, kept while you look elsewhere. */
type Edit = { text: string; was: number; draft: string; files: string[] };
const edits = new Map<string, Edit>();

const clip = (s: string, n = 32) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** What to change, without the words that say nothing is approved. */
const inShort = (picks: Record<number, string>) => Object.fromEntries(Object.entries(picks).map(([n, p]) => [n, turnedDown(p) ? turnedDownWords(turnedDown(p)!) : p]));
const without = (picks: Record<number, string>, n: number) => Object.fromEntries(Object.entries(picks).filter(([k]) => Number(k) !== n));

export function LeadTalk({ lead, agent }: { lead: LeadEntry; agent: Agent }) {
  const state = useAppState();
  const { agents, projects, worktrees } = state;
  const assistant = !!lead.assistant;
  const read = useTranscriptRead(agent);
  const { t, view } = read;
  const entries = t?.entries;
  const root = worktrees[agent.worktree_id]?.path ?? "";
  const thread = chatThread(agent);
  const box = useRef<HTMLTextAreaElement>(null);
  const d = useDraft(agent, box);
  const pastes = usePasteBox(agent.id, d, box);

  // What's held for its next wake shows now, not when it goes.
  const held = useDeskRecord(agent.id).held;
  const lastN = entries?.length ? entries[entries.length - 1].n : -1;
  const all = useMemo(() => {
    const said = entries ?? [];
    const named = { leadId: agent.id, name: (id: string) => agents[id]?.name };
    if (assistant) {
      const started = startedHere({ projects, worktrees, agents, machineOf: state.machineOf, prs: state.prs }, lead.machine, said);
      return withSystemRows(chatItems(said, { ...named, tasks: started.map((x) => x.task), noOpening: true }), systemRows(started));
    }
    const waiting = held.length ? [{ n: lastN + 0.5, kind: "you" as const, text: held.join("\n"), at: said[said.length - 1]?.at ?? 0 }] : [];
    return chatItems([...said, ...waiting], { ...named, noOpening: said[0]?.n === 0 && !isOpening(said[0].text) });
  }, [entries, assistant, held, lastN, agent.id, agents, projects, worktrees, state.machineOf, state.prs, lead.machine]);

  // It opens on what you said last; the log is found again by its ref.
  const log = useRef<HTMLDivElement>(null);
  const { items, hidden, showAll, reveal } = useTalkFold(all, !!t, log);

  // The queue as you wrote it: the lines held for it went along underneath.
  const line = state.queue[agent.id];
  const queue = useMemo(() => (line ?? []).map((q) => ({ ...q, text: splitHeld(q.text).words.trim() })).filter((q) => q.text), [line]);
  const talk = useMemo(() => talkOf(entries ?? []), [entries]);
  const changing = useChanging(thread, talk);
  const draft = yourPicks(talk, d.draft);
  // "1 B" with a decision taken up again is for that one, whatever's asked since.
  const redo = [...changing.list].reverse().find((o) => Object.keys(typedAnswers(o, draft, "own").picks).length);
  // "1 A, 2 B", the 2 on the card before: each part goes to its own.
  const across = useMemo(() => (redo ? null : acrossCards(talk, draft)), [redo, talk, draft]);
  const dec = useDecisions(talk, thread, redo ? "" : (across?.own ?? draft), (to) => (across && setBack(pickedBack), d.setDraft(to)), queue, false, true);

  // What you sent, shown at once, until the log has it.
  const [pending, setPending] = useSends(thread, agent.status !== "running" && !line?.length);
  const sent = useMemo(() => notLanded(pending, entries), [pending, entries]);
  useEffect(() => {
    if (sent.length < pending.length) setPending(() => sent);
  }, [sent, pending.length, setPending]);
  const going = sent.filter((m) => !queue.some((q) => q.text === m.text));
  const mine = [...going, ...queue].map((m) => m.text);

  // Opening the chat (or a reply landing while it's open) is seeing it.
  const reply = useMemo(() => {
    const last = replyIn(entries ?? []);
    // What's on its way has answered what it answers.
    return last && { n: last.n, text: last.text, at: last.at, open: openCount(withSends(entries!, mine), putAwayIn(thread)), questions: questionsIn(withSends(entries!, mine), putAwayIn(thread)) };
    // `undecided` moves when you put one away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, thread, dec.undecided, mine.join("\n\n")]);
  useEffect(() => {
    if (t) noteReply(agent.id, reply);
  }, [t, reply, agent.id]);
  useEffect(() => {
    if (reply) markLeadSeen(getState().agents[agent.id] ?? agent, reply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply?.n, reply?.at, agent.id]);

  // What's on its way answers too: marked on its card, and not open any more.
  const given = useMemo(() => {
    return mine.length ? answersGiven([...talk, ...mine.map((text, i) => ({ n: lastN + 1 + i, kind: "you", text }))]) : dec.answered;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talk, dec.answered, mine.join("\n\n"), lastN]);
  const earlier = useMemo(
    () =>
      standingIn(dec.undecided, talk, putAwayIn(thread))
        .map((o) => ({ ...o, asks: o.asks.filter((a) => !given[o.entry]?.[a.n]) }))
        .filter((o) => o.asks.length),
    [dec.undecided, talk, thread, given],
  );

  // Picked on earlier replies, on their cards or in the strip over the box; they go with what you say.
  const [back, setBackNow] = useState<Back>(() => backs.get(thread) ?? {});
  const setBack = (next: Back) => (backs.set(thread, next), setBackNow(next));
  useCarried(dec, earlier, back, setBack);
  // "1 A, 2 B" typed with nothing newer to answer is for the card before, as is a number the latest doesn't have: shown on it as it's typed.
  const latestText = talk[talk.length - 1]?.text ?? "";
  const own = dec.latestCard?.asks.filter((a) => a.options.length) ?? [];
  const typedOn = redo ?? ((across ? false : own.length ? Object.keys(answersIn(draft)).some((n) => own.some((a) => a.n === Number(n))) : offersOwn(latestText, draft)) ? undefined : [...earlier].reverse().find((o) => Object.keys(typedAnswers(o, across?.rest ?? draft, "own").picks).length && (!own.length || Object.keys(answersIn(draft)).length)));
  const typedBack = typedOn ? typedAnswers(typedOn, across?.rest ?? draft, "own") : null;
  const left = across?.own ?? typedBack?.rest.trim() ?? "";
  const pickedBack: Back = typedOn ? { ...back, [typedOn.entry]: { ...back[typedOn.entry], ...typedBack!.picks } } : back;
  const pickEarlier = (entry: number, n: number, letter: string) => {
    stayPut();
    // A tap takes over what was typed, so it isn't said twice.
    if (typedOn) d.setDraft(left);
    setBack(pickBack(pickedBack, entry, n, letter));
    if (!document.activeElement?.matches(":focus-visible")) box.current?.focus({ preventScroll: true });
  };

  const putAside = (u: { entry: number }) => {
    dec.dismiss(u);
    box.current?.focus({ preventScroll: true });
    flash("Put those decisions away", 8000, { label: "Undo", run: () => (dec.dismiss(u, true), box.current?.focus()) });
  };

  const prompted = agent.status === "needs_feedback";
  // A click goes back to the box, where Enter sends it; the arrow keys stay on the choices.
  const onPick = (n: number, letter: string) => {
    stayPut();
    dec.pick(n, letter);
    if (!document.activeElement?.matches(":focus-visible")) box.current?.focus({ preventScroll: true });
  };
  const answeredNow = given[dec.latest] ?? {};
  // The one set large: the newest reply that still asks.
  const firstOpen = own.some((a) => !answeredNow[a.n]) ? dec.latest : earlier[earlier.length - 1]?.entry;
  // An answer that went, taken up again: its options are back until the new one goes.
  const change = (entry: number, n: number) => {
    if (changing.has(entry, n)) setBack({ ...back, [entry]: without(back[entry] ?? {}, n) });
    changing.toggle(entry, n);
  };
  // Your own words are kept on the question: Enter sends from the box.
  const toBox = () => box.current?.focus({ preventScroll: true });
  // "More context" isn't an answer: what you've picked and written stays. Until its turn is over, once.
  const context = (n: number) => {
    const since = [...mine, ...(agent.status === "running" ? talk.filter((e) => e.kind === "you" && e.n > n).map((e) => e.text) : [])];
    return { onContext: blocked ? undefined : (q: string, k: number) => void send(contextLine(q, k)), gettingContext: (q: string) => contextAsked(q, since) };
  };
  const replyOf = (n: number): ReplyBits => {
    const marks = dec.revs.get(n);
    const answered = given[n] ?? {};
    const onConfirm = () => void send();
    if (n === dec.latest) return { live: true, sent: false, picks: dec.shown, answered, onPick, onConfirm, onKept: toBox, ...context(n), thread: dec.latestThread, marks, settled: !!dec.latestCard?.asks.some((a) => a.options.length) && dec.latestCard.asks.every((a) => !a.options.length || answered[a.n]) };
    // One before it still waits on you: answered on its own card, or in the strip over the box.
    if (earlier.some((o) => o.entry === n) || changing.list.some((o) => o.entry === n)) return { live: true, sent: false, small: n !== firstOpen, onAway: earlier.some((o) => o.entry === n) ? () => putAside({ entry: n }) : undefined, picks: pickedBack[n] ?? {}, answered: changing.without(n, answered), given: answered, onChange: (k) => change(n, k), onPick: (k, letter) => pickEarlier(n, k, letter), onConfirm, onKept: toBox, ...context(n), marks };
    const away = putAwayIn(thread).has(n);
    return { live: false, sent: true, onBack: away ? () => (stayPut(), dec.dismiss({ entry: n }, true)) : undefined, picks: answered, onPick, onChange: (k) => change(n, k), marks, settled: true };
  };
  // A question it passed on in words, until you say something.
  const asking = useMemo(() => {
    const n = sent.length || queue.length ? -1 : liveReply(items, (text) => splitAsks(text).asks.length > 0);
    const it = items.find((x) => x.kind === "pet" && x.n === n);
    return it?.kind === "pet" && splitAsks(it.text).asks.length ? n : -1;
  }, [items, sent.length, queue.length]);
  const [answeringQ, setAnsweringQ] = useState<string | null>(null);

  // The question on its screen, to answer here: the prompt it waits on, or
  // before its first turn one its hooks can't report.
  const screenAsk = useScreenAsk(agent, readsScreen({ status: agent.status, replied: items.some((it) => it.kind === "pet") }));
  const gate = useSendGate(agent, false, queue.length);
  const down = state.link.state !== "connected";
  const activity = leadActivity({ status: agent.status, queued: 0, sending: going.length, onScreen: !!screenAsk });
  const working = activity === "working" && !gate.lost && !down;
  const lastItem = items[items.length - 1];
  const lastIsPet = lastItem?.kind === "pet" && !going.length;
  const dots = useDots(working, !lastIsPet);

  // Kept at the bottom as things land, unless you've scrolled up to read, and gliding there.
  const follow = useTalkFollow(log, { ready: !!t || view.kind === "empty", count: all.length + going.length + queue.length, version: [items, going.length, queue, dots, screenAsk, given, changing.list] });
  const { stayPut } = follow;
  const toLatest = () => {
    follow.toLatest();
    box.current?.focus({ preventScroll: true });
  };
  const showReply = (n: number) => (reveal(), log.current?.querySelector(`[data-n="${n}"]`)?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }));
  useEffect(() => box.current?.focus({ preventScroll: true }), [agent.id]);

  const answerable = changing.withOpen(earlier);
  const behindIt = backLines(pickedBack, answerable);
  const oneCard = Object.values(pickedBack).filter((x) => Object.values(x).some(Boolean)).length === 1;
  const drafted = (typedBack?.rest.trim() && oneCard && inYourWords(behindIt, draft.trim())) || [pickedBack === back ? draft.trim() : left, behindIt].filter(Boolean).join("\n");
  const said = withPastes(answerText(dec.picks, drafted), pastes.list);
  // Its turn may end on another card before this gets there: what waits says which one it answers.
  const waitsForIt = agent.status === "running" || agent.status === "terminated" || prompted || state.link.state !== "connected" || queue.length > 0;
  const named = () => {
    const quote = waitsForIt && Object.keys(dec.shown).length ? quoteOf(talk, dec.latest) : null;
    if (!quote || !dec.latestCard) return said;
    const its = backLines({ [dec.latest]: dec.shown }, [{ entry: dec.latest, quote, asks: dec.latestCard.asks }]);
    // Said with anything more than letters, your words go along whole.
    const typed = typedAnswers(dec.latestCard, across?.own ?? draft);
    const more = Object.keys(typed.picks).length > 0 && (!!typed.rest.trim() || !Object.keys(answersIn(draft)).length) && draft.trim().length > 3;
    const whole = more ? inYourWords(its, draft.trim()) : null;
    return withPastes([whole ? "" : typed.rest.trim(), whole ?? its, behindIt].filter(Boolean).join("\n"), pastes.list);
  };
  const blocked = gate.blocked;
  const busy = useRef(false);
  /** The queued message being edited, and what goes back if you don't. */
  const edited = useMemo(() => ({ get current() { return edits.get(thread) ?? null; }, set current(e: Edit | null) { e ? edits.set(thread, e) : edits.delete(thread); } }), [thread]);
  const send = async (given?: string) => {
    const words = (given ?? named()).trim();
    if (!words || blocked || busy.current) return;
    // "Open the login thread": there at once, with nothing to ask (S175).
    if (assistant && !d.files.length && !pastes.list.length && words === d.draft.trim() && goPlainly(words)) return d.setDraft("");
    // Something to ask first leaves what you were writing where it was.
    if (given) {
      setPending((s) => [...s, { text: words, after: lastN, at: Date.now() }]);
      return void inOrder(agent.id, () => sayToLead(agent, words, t?.turnEndedAt)).catch((err) => (setPending((s) => s.filter((m) => m.text !== words)), flash(`Couldn't send it: ${err instanceof Error ? err.message : String(err)}`, 6000)));
    }
    if (dec.stale.length) {
      dec.tap(Object.fromEntries(Object.entries(dec.picks).filter(([n]) => !dec.stale.includes(Number(n)))));
      return flash("That decision changed before your answer went. Pick again.", 6000);
    }
    const wait = pastesBlock(pastes.list) ?? copyingBlock(agent.id);
    if (wait) return flash(wait, 4000);
    busy.current = true;
    if (pastes.list.length && !(await pastes.check())) {
      busy.current = false;
      return flash(MISSING, 6000);
    }
    const place = edited.current?.was ?? -1;
    edited.current = null;
    const before = { changing: changing.list, draft: d.draft, files: d.files, back, tapped: dec.tapped, pastes: pastes.take() };
    const answers = readerAnswer(dec.latestCard, dec.picks, drafted, earlier);
    const mine: OnItsWay = { text: words, after: lastN, at: Date.now() };
    follow.sending(box.current);
    d.setDraft("");
    dec.setTapped(NO_TAPS);
    setBack({});
    // One you only asked about stays taken up.
    changing.put(changing.list.map((o) => ({ ...o, asks: o.asks.filter((a) => !pickedBack[o.entry]?.[a.n]) })).filter((o) => o.asks.length));
    box.current?.focus({ preventScroll: true });
    // Said without picking anything, the decision is still yours to make.
    if (Object.keys(dec.shown).length || asking >= 0) dec.setQueued({ entry: dec.latest, picks: dec.shown, text: words, how: "sent" });
    // A command leaves no words of yours in the log to wait for.
    if (!/^\/[\w:-]+(\s|$)/.test(words) && commandOf(words) === null) setPending((s) => [...s, mine]);
    setAnsweringQ(null);
    // The next can be written and sent meanwhile; it goes after this one.
    busy.current = false;
    try {
      const how = await inOrder(agent.id, () => sayToLead(agent, words, t?.turnEndedAt));
      dec.setQueued((q) => (q.text === words ? { ...q, how } : q));
      if (how === "queued") inPlace(words, place);
      if (answers) recordResolved({ id: agent.id, name: lead.title, card: dec.latestCard, earlier, prompt: null }, answers);
    } catch (err) {
      // It didn't go: what you wrote and picked is back, before anything typed since.
      setPending((s) => s.filter((m) => m !== mine));
      dec.setQueued({ entry: -1, picks: {}, text: "", how: "sent" });
      dec.setTapped(before.tapped);
      setBack(before.back);
      changing.put(before.changing);
      d.setDraft([before.draft, draftFor(agent.id)].filter((x) => x.trim()).join("\n"), [...new Set([...before.files, ...filesFor(agent.id)])]);
      pastes.put(before.pastes);
      flash(`Couldn't send it: ${err instanceof Error ? err.message : String(err)}`, 6000);
    }
  };

  /** `words`, just queued, back to the place in line it had. */
  const inPlace = (words: string, was: number) => {
    const its = (getState().queue[agent.id] ?? []).filter((x) => splitHeld(x.text).words.trim() === words).pop();
    if (its && was >= 0) moveInQueue(agent.id, its.id, was);
  };
  const requeue = (words: string, was: number) =>
    void inOrder(agent.id, () => sayToLead(agent, words))
      .then(() => inPlace(words, was))
      .catch(() => d.setDraft([draftFor(agent.id), words].filter((x) => x.trim()).join("\n")));
  // Taken back off the queue, with what was held for it held again.
  const takeBack = (q: Queued, edit: boolean) => {
    const lines = splitHeld((line ?? []).find((x) => x.id === q.id)?.text ?? "").lines;
    const at = (line ?? []).findIndex((x) => x.id === q.id);
    // Another being changed goes back to its place first, with what you changed of it.
    const other = edit ? edited.current : null;
    const was = other && other.was <= at ? at + 1 : at;
    if (other) (requeue(other.draft.trim() ? other.text : named().trim() || other.text, other.was), dec.setTapped(NO_TAPS), setBack({}));
    unqueue(agent.id, q.id);
    setPending((s) => s.filter((m) => m.text !== q.text));
    if (!assistant) void holdLines(agent.id, lines);
    box.current?.focus();
    if (!edit) return flash("Removed your queued message", 8000, { label: "Undo", run: () => (box.current?.focus(), requeue(q.text, was)) });
    const before = other ? other.draft : d.draft;
    edited.current = { text: q.text, was, draft: before, files: other ? other.files : d.files };
    // Its answers go back to being picks, on their cards.
    const { back: picked, rest } = takeLines(q.text, new Map([...earlier, ...(dec.latest >= 0 ? [{ entry: dec.latest, quote: quoteOf(talk, dec.latest) ?? "" }] : []), ...dec.undecided].map((o) => [o.quote, o.entry])));
    const { [dec.latest]: here, ...others } = picked;
    if (here) dec.tap({ ...(other ? {} : dec.picks), ...here });
    if (Object.keys(others).length) setBack({ ...(other ? {} : back), ...others });
    d.setDraft([rest, before].filter((x) => x.trim()).join("\n\n"));
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, picking: boolean) => {
    if (picking || e.nativeEvent.isComposing) return;
    if (e.key === "Escape" && (pastes.peek || edited.current || answeringQ || behindIt || changing.list.length > 0 || answerText(dec.picks, ""))) {
      e.preventDefault();
      e.stopPropagation();
      if (pastes.peek) return pastes.closePeek();
      // The message you were editing goes back as it was.
      const was = edited.current;
      edited.current = null;
      if (was) (d.setDraft(was.draft, was.files), requeue(was.text, was.was));
      (dec.setTapped(NO_TAPS), setBack({}), changing.clear(), setAnsweringQ(null));
    } else if (e.key === "Tab" && !d.draft && !e.shiftKey && !answerOne && toPick.some((a) => dec.recommended[a.n])) {
      e.preventDefault();
      dec.tap({ ...dec.picks, ...Object.fromEntries(toPick.flatMap((a) => (dec.recommended[a.n] ? [[a.n, dec.recommended[a.n]]] : []))) });
    } else if (e.key === "ArrowUp" && !d.draft && !e.shiftKey && !e.metaKey && !e.altKey) {
      // Up to the newest decision, whose arrows and letters pick.
      const first = [...(log.current?.querySelectorAll<HTMLElement>(`[data-n="${own.some((a) => !answeredNow[a.n]) ? dec.latest : earlier[earlier.length - 1]?.entry}"] .rd-pick:not(:disabled)`) ?? [])].find((x) => x.tabIndex === 0);
      if (first) (e.preventDefault(), first.focus());
    } else if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) void send();
    }
  };

  const cardShown = useInView(log, [...earlier.map((o) => o.entry), dec.latest], items.length);
  const unseen = earlier.filter((o) => !cardShown.has(o.entry));
  const lastSaid = lastItem?.kind === "pet" ? quoteOf(talk, lastItem.n) : null;
  const shortHere = (text: string) => saidShort(text).replaceAll(` · on “${lastSaid}”`, "");
  const rows = useMemo(() => talkRows(items, (n) => n === dec.latest), [items, dec.latest]);
  const starts = useMemo(() => runStarts(rows.flatMap((r) => (r.kind === "item" ? [r.item] : []))), [rows]);
  const days = dayLabels(items);
  // Older replies with nothing to answer or fill in: these don't change as you type.
  const plain = useMemo(() => new Set(items.flatMap((it) => (it.kind === "pet" && !it.text.includes("```") && !readCard(it.text).asks.length ? [it.n] : []))), [items]);
  const toPick = own.filter((a) => !(dec.shown as Record<number, string>)[a.n] && !answeredNow[a.n]);
  const unpicked = toPick.length;
  // The live card, once later lines have pushed it out of sight.
  const above = unpicked > 0 && !cardShown.has(dec.latest) && !(lastItem?.kind === "pet" && lastItem.n === dec.latest);
  const waits = activity === "prompt" || unpicked > 0 || asking >= 0 || earlier.length > 0;
  // Until its answer goes, a question holds the page.
  const asked = activity === "prompt" || own.some((a) => !answeredNow[a.n]) || asking >= 0 || earlier.length > 0;
  const status: AvatarStatus = waits ? "calling" : working ? "working" : "idle";
  const tapped = [answerText(inShort(dec.picks), ""), ...answerable.flatMap(({ entry: n, quote }) => (answerText(pickedBack[n] ?? {}, "") ? [`${answerText(inShort(pickedBack[n]), "").replace(/\n/g, ", ")}, ${answerable.length > 1 ? `on “${clip(quote)}”` : "earlier"}`] : []))].filter(Boolean).join(" · ");
  const waitingOn = unpicked + earlier.reduce((k, o) => k + o.asks.length, 0);
  // One taken up again: how to answer it, or leave it.
  const again = changing.list[changing.list.length - 1];
  const redoing = again && `Say ${again.asks[0].n} ${again.asks[0].options.find((o) => o.letter !== given[again.entry]?.[again.asks[0].n])?.letter ?? "A"}, or Esc to keep your answer`;
  const answerOne = answeringQ && asking >= 0 ? `Your answer: ${answeringQ}` : tapped ? "Add a note to your answers, or just send" : redoing;
  const placeholder = blocked || answerOne || (waitingOn > 0 ? (unpicked ? sayHint(toPick, dec.recommended) : sayHint(earlier[earlier.length - 1]?.asks ?? [])) : assistant ? "Ask what's waiting, or hand it something to start" : "Ask about any project, or hand one some work");
  const stopped = agent.status === "terminated" && !gate.lost && !down;
  const sendsWhen = stopped ? "Queued. It sends once it's running again" : down ? "Not connected. It sends once you're back" : working || agent.status === "running" ? "Queued. It sends when this turn ends" : prompted ? "Queued. It sends once the prompt is answered" : "Queued. It goes in a moment";

  return (
    <section className="chat talk" style={tintVars(lead.pet)} aria-label={assistant ? "Chat with the assistant" : "Chat with every project's top lead"}>
      <ThreadTabs />
      <LeadHead lead={lead} agent={agent} status={status} state={gate.lost ? "Out of reach" : down ? "Reconnecting" : stopped ? "Stopped" : activity === "prompt" ? "Waiting on a prompt" : working ? "Working" : waits ? "Needs your answer" : "Ready"} />
      <TalkBody asked={asked} ready={!!t || view.kind === "empty"}>
        <div className="talk-main">
          <div
            className="chat-log"
            ref={log} onKeyDownCapture={(e) => e.key === "Escape" && e.target instanceof HTMLTextAreaElement && requestAnimationFrame(toBox)} onKeyDown={(e) => e.key === "Escape" && changing.list.length > 0 && (e.preventDefault(), e.stopPropagation(), changing.clear(), box.current?.focus())}
            role="log"
            aria-label="Conversation"
            tabIndex={-1}
            onScroll={follow.onScroll}
          >
            <div className="talk-col">
            <Where.Provider value={{ from: agent.id, root, prUrl: null, turnEndedAt: t?.turnEndedAt ?? null, run: false }}>
              {view.kind === "error" ? (
                <ReadError reason={view.reason} retrying={read.retrying} onRetry={read.retry} />
              ) : view.kind === "loading" && view.cue && !screenAsk ? (
                <p className="chat-empty">Reading the conversation…</p>
              ) : null}
              {!!t?.dropped && (
                <p className="chat-event">
                  Earlier messages aren't shown.{" "}
                  <button type="button" className="link-btn" onClick={() => openLeadTerminal(agent.id)}>
                    Open its terminal
                  </button>
                </p>
              )}
              {(t || view.kind === "empty") && <TalkHello lead={lead} blocked={!!blocked} onAsk={screenAsk || items.length || sent.length || queue.length ? undefined : (q) => void send(q)} />}
              {hidden > 0 && (
                <button type="button" className="link-btn talk-earlier" onClick={showAll}>
                  {hidden} earlier {hidden === 1 ? "message" : "messages"}
                </button>
              )}
              {rows.map((r) => {
                if (r.kind === "steps") return <TalkSteps key={r.key} steps={r.steps} day={days.get(r.steps[0].key)} />;
                const { item: it, at } = r;
                const before = items[at - 1];
                return (
                  <ChatLine
                    key={r.key}
                    item={it}
                    under={it.kind === "me" && before?.kind === "pet" ? quoteOf(talk, before.n) : null}
                    lead={lead}
                    day={days.get(it.key)}
                    first={starts.has(it.key)}
                    reply={it.kind !== "pet" ? undefined : it.n !== dec.latest && plain.has(it.n) ? SAID : replyOf(it.n)}
                    onAnswer={it.kind === "pet" && it.n === asking ? (q) => (setAnsweringQ(q), box.current?.focus()) : undefined}
                    entries={entries}
                    yours={it.kind !== "pet" || plain.has(it.n) ? undefined : { box: d.draft, going: mine }}
                  />
                );
              })}
              {going.map((m) => (
                <div key={m.at} className="chat-say is-me is-sending">
                  <div className="chat-bubble">
                    <SentBody text={shortHere(m.text)} from={agent.id} fold={`${agent.id}:${m.at}`} />
                  </div>
                </div>
              ))}
              <LeadPrompt lead={lead} agent={agent} ask={screenAsk} waits={activity === "prompt"} />
              {dots && <Typing lead={lead} first={!lastIsPet} since={agent.status === "running" ? agent.status_changed_at : null} />}
              {queue.map((q, i) => (
                <div key={q.id} className="chat-say is-me is-queued">
                  <div className="chat-bubble">
                    <SentBody text={shortHere(q.text)} from={agent.id} fold={`${agent.id}:${q.id}`} />
                  </div>
                  <p className="talk-queued" role="status">
                    {q.sending ? "Sending…" : i === queue.length - 1 ? (queue.length > 1 ? sendsWhen.replace("It sends", "They send").replace("It goes", "They go") : sendsWhen) : null}
                    {!q.sending && (
                      <>
                        <button type="button" className="link-btn" onClick={() => takeBack(q, true)}>
                          Edit
                        </button>
                        <button type="button" className="link-btn" onClick={() => takeBack(q, false)}>
                          Remove
                        </button>
                      </>
                    )}
                  </p>
                </div>
              ))}
            </Where.Provider>
            </div>
            <TalkLatest follow={{ ...follow, toLatest }} />
          </div>
          <div className="talk-foot">
            {gate.lost ? (
              <OfflineCard {...gate.lost} />
            ) : (
              down && (
                <p className="talk-down" role="status">
                  Observatory lost its connection to nebula and is reconnecting. What you send waits here.
                </p>
              )
            )}
            {stopped && (
              <p className="talk-down" role="status">
                {assistant ? "The assistant" : "The top lead"} has stopped. {waitingOn > 0 ? "Your decisions keep, and what you send waits for it." : "What you send waits for it."}
                <button type="button" className="btn btn-sm" onClick={() => void restartAssistant(agent.id, assistant ? "the assistant" : "the top lead")}>
                  Restart
                </button>
              </p>
            )}
            {assistant && <PlaceButton />}
            {above && (
              <button type="button" className="talk-above" onClick={() => showReply(dec.latest)}>
                {unpicked === 1 ? "1 decision is" : `${unpicked} decisions are`} waiting on you<span>Show ↑</span>
              </button>
            )}
            {/* Over the strip, which stays put as a pick shows here. */}
            {(tapped || pastes.list.length > 0 || pastes.note) && (
              <div className="talk-carries">
                {tapped && (
                  <span className="rd-picked" title={tapped}>
                    <span className="rd-picked-text">{tapped}</span>
                    <button type="button" className="link-btn" onClick={() => (dec.setTapped(NO_TAPS), setBack({}), changing.clear(), pickedBack !== back && d.setDraft(typedBack!.rest), box.current?.focus())} aria-label="Clear the answers">
                      ×
                    </button>
                  </span>
                )}
                <PasteChips box={pastes} onFocusBox={() => box.current?.focus()} />
              </div>
            )}
            {unseen.length > 0 && (
              <OpenDecisions
                open={unseen}
                onShow={showReply}
                picked={(u) => pickedBack[u.entry] ?? {}}
                // Not while you're writing the answer there.
                onAnswer={(u, n, letter) => (pickEarlier(u.entry, n, letter), document.activeElement instanceof HTMLTextAreaElement || toBox())}
                onDismiss={putAside}
                unfolded={!unpicked && unseen.reduce((k, o) => k + o.asks.length, 0) < 3}
                onConfirm={() => void send()}
                onKept={toBox}
              />
            )}
            <form
              className="chat-compose"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <Attached draft={d.draft} files={d.files} from={agent.id} onRemove={(token) => (d.setDraft(withoutToken(d.draft, token)), box.current?.focus())} />
              <ChatTools type={v => d.type(v, v.length)} source={agent.id} files={d.files} text={d.words} box={box} disabled={!!blocked} />
              <ReplyBox box={box} root={root} text={d.words} caret={d.caret} composer label={`Message ${assistant ? "the assistant" : "the top lead"}`} onType={d.type} onCaret={d.setCaret} onPaste={pastes.onPaste} onKeyDown={onKey} placeholder={placeholder} />
              {agent.status === "running" && !said && !gate.lost ? (
                <StopButton agent={agent} />
              ) : (
                <button type="submit" className="btn chat-send" disabled={!said || !!blocked} title={blocked ?? "↵ sends, ⇧↵ starts a new line"}>
                  {agent.status === "running" || down || stopped || prompted ? "Queue" : "Send"}
                </button>
              )}
            </form>
          </div>
        </div>
        <TalkSide lead={lead} entries={entries} />
      </TalkBody>
    </section>
  );
}
