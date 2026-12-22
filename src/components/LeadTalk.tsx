// The chat with the top lead ("All projects"), and with the assistant (S97):
// your messages on the right, its replies on the left in its colour, its
// face (S30) beside the first of each run, and what the app or another thread
// said to it as small lines. A reply is set as the Read view sets one, its
// decisions stay open until you answer or put them away (topTalk.ts), and
// what you send shows at once: on its way, or queued with a way to take it
// back.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { assistantTasks, systemRows, withSystemRows } from "../nebula/assistant";
import { isOpening } from "../nebula/chatAside";
import { draftFor, withoutToken } from "../nebula/drafts";
import { holdLines } from "../nebula/leadBook";
import { chatThread, markLeadSeen, noteReply, openLeadTerminal } from "../nebula/leadCalls";
import type { LeadEntry } from "../nebula/leadChat";
import { sayToLead } from "../nebula/leadDeskActions";
import { useDeskRecord } from "../nebula/leadDeskStore";
import { splitHeld } from "../nebula/leadWake";
import { MISSING, pastesBlock, withPastes } from "../nebula/pastes";
import { chatItems, leadActivity, liveReply, readsScreen, runStarts, splitAsks } from "../nebula/projectChat";
import { putAwayIn } from "../nebula/putAway";
import { unqueue, type Queued } from "../nebula/queue";
import { reducedMotion } from "../nebula/reducedMotion";
import { answersGiven, answerText } from "../nebula/replycard";
import { readerAnswer } from "../nebula/resolvedDecisions";
import { recordResolved } from "../nebula/resolvedStore";
import { flash, getState, useAppState } from "../nebula/store";
import { answerFor, answersFor, notLanded, openCount, replyIn, standingIn, talkOf, type OnItsWay } from "../nebula/topTalk";
import type { Agent } from "../nebula/types";
import { ChatLine, dayLabels, SayAvatar, type ReplyBits } from "./ChatLines";
import { tintVars, type AvatarStatus } from "./LeadAvatar";
import { LeadHead, LeadPrompt } from "./LeadHead";
import { NO_TAPS, OfflineCard, OpenDecisions, PasteChips, ReadError, ReplyBox, SentBody, useDecisions, useDraft, useNow, usePasteBox, useSendGate, useTranscriptRead, Where } from "./reader";
import { Attached } from "./ReaderAttach";
import { StopButton } from "./ReaderArrival";
import { useScreenAsk } from "./useScreenAsk";

import "./leadTalk.css";

/** Each thread's sends one after another, in the order you made them. */
const lines = new Map<string, Promise<unknown>>();
function inOrder<T>(thread: string, go: () => Promise<T>): Promise<T> {
  const next = (lines.get(thread) ?? Promise.resolve()).then(go, go);
  lines.set(thread, next);
  return next;
}

/** What to ask first, in an empty chat. */
const STARTERS = ["What's waiting on me?", "What should I do next?", "What changed since yesterday?"];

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
  const items = useMemo(() => {
    const said = entries ?? [];
    const named = { leadId: agent.id, name: (id: string) => agents[id]?.name };
    if (assistant) {
      // What it starts runs on its own machine, which may have a project of the same name as another.
      const its = <T,>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).filter(([id]) => (state.machineOf[id] ?? null) === lead.machine));
      const started = assistantTasks(said, { projects: its(projects), worktrees: its(worktrees), agents: its(agents) }, Date.now());
      return withSystemRows(chatItems(said, { ...named, tasks: started.map((x) => x.task), noOpening: true }), systemRows(started));
    }
    const waiting = held.length ? [{ n: lastN + 0.5, kind: "you" as const, text: held.join("\n"), at: said[said.length - 1]?.at ?? 0 }] : [];
    return chatItems([...said, ...waiting], { ...named, noOpening: said[0]?.n === 0 && !isOpening(said[0].text) });
  }, [entries, assistant, held, lastN, agent.id, agents, projects, worktrees, state.machineOf, lead.machine]);

  // The queue as you wrote it: the lines held for it went along underneath.
  const line = state.queue[agent.id];
  const queue = useMemo(() => (line ?? []).map((q) => ({ ...q, text: splitHeld(q.text).words.trim() })).filter((q) => q.text), [line]);
  const talk = useMemo(() => talkOf(entries ?? []), [entries]);
  const dec = useDecisions(talk, thread, d.draft, d.setDraft, queue, false, true);

  // Opening the chat (or a reply landing while it's open) is seeing it.
  const reply = useMemo(() => {
    const last = replyIn(entries ?? []);
    return last && { n: last.n, text: last.text, at: last.at, open: openCount(entries!, putAwayIn(thread)) };
    // `undecided` moves when you put one away.
  }, [entries, thread, dec.undecided]);
  useEffect(() => {
    if (t) noteReply(agent.id, reply);
  }, [t, reply, agent.id]);
  useEffect(() => {
    if (reply) markLeadSeen(getState().agents[agent.id] ?? agent, reply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply?.n, reply?.at, agent.id]);

  // What you sent, shown at once, until the log has it.
  const [pending, setPending] = useState<OnItsWay[]>([]);
  const sent = useMemo(() => notLanded(pending, entries), [pending, entries]);
  useEffect(() => {
    if (sent.length < pending.length) setPending(sent);
  }, [sent, pending.length]);
  const going = sent.filter((m) => !queue.some((q) => q.text === m.text));
  // What's on its way answers too: marked on its card, and not open any more.
  const given = useMemo(() => {
    const mine = [...going, ...queue].map((m, i) => ({ n: lastN + 1 + i, kind: "you", text: m.text }));
    return mine.length ? answersGiven([...talk, ...mine]) : dec.answered;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talk, dec.answered, queue, sent, lastN]);
  const earlier = useMemo(
    () =>
      standingIn(dec.undecided, talk, putAwayIn(thread))
        .map((o) => ({ ...o, asks: o.asks.filter((a) => !given[o.entry]?.[a.n]) }))
        .filter((o) => o.asks.length),
    [dec.undecided, talk, thread, given],
  );

  // What was said when the chat opened sits still; replies after it fade in.
  const known = useRef<Set<string> | null>(null);
  if (t && !known.current) known.current = new Set(items.map((it) => it.key));
  const fresh = (key: string) => !!known.current && !known.current.has(key);

  const prompted = agent.status === "needs_feedback";
  // A click goes back to the box, where Enter sends it; the arrow keys stay on the choices.
  const onPick = (n: number, letter: string) => {
    dec.pick(n, letter);
    if (!document.activeElement?.matches(":focus-visible")) box.current?.focus({ preventScroll: true });
  };
  const replyOf = (n: number): ReplyBits => {
    const marks = dec.revs.get(n);
    if (n !== dec.latest) return { live: false, sent: true, picks: given[n] ?? {}, onPick, marks };
    return { live: !dec.showQueued && !prompted, sent: dec.showQueued, picks: dec.showQueued ? dec.queued.picks : dec.shown, onPick, onConfirm: () => void send(), thread: dec.latestThread, marks };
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

  // Kept at the bottom as things land, unless you've scrolled up to read.
  const log = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const top = useRef(0);
  const [behind, setBehind] = useState(false);
  const [missed, setMissed] = useState(false);
  const count = items.length + going.length + queue.length;
  const was = useRef(count);
  useLayoutEffect(() => {
    const el = log.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
    else if (count > was.current) setMissed(true);
    was.current = count;
  }, [count, working, t, !!screenAsk]);
  // And as the foot grows or the window shrinks.
  useEffect(() => {
    const el = log.current;
    if (!el) return;
    const seen = new ResizeObserver(() => pinned.current && (el.scrollTop = el.scrollHeight));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const toLatest = () => {
    const el = log.current;
    if (!el) return;
    pinned.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: reducedMotion() ? "auto" : "smooth" });
    box.current?.focus({ preventScroll: true });
  };
  const showReply = useCallback((n: number) => log.current?.querySelector(`[data-n="${n}"]`)?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }), []);
  useEffect(() => box.current?.focus({ preventScroll: true }), [agent.id]);

  const said = withPastes(answerText(dec.picks, d.draft), pastes.list);
  const blocked = gate.blocked;
  const busy = useRef(false);
  const send = async (given?: string) => {
    const words = (given ?? said).trim();
    if (!words || blocked || busy.current) return;
    if (dec.stale.length) {
      dec.tap(Object.fromEntries(Object.entries(dec.picks).filter(([n]) => !dec.stale.includes(Number(n)))));
      return flash("That decision changed before your answer went. Pick again.", 6000);
    }
    const wait = pastesBlock(pastes.list);
    if (wait) return flash(wait, 4000);
    busy.current = true;
    if (pastes.list.length && !(await pastes.check())) {
      busy.current = false;
      return flash(MISSING, 6000);
    }
    const before = { draft: d.draft, tapped: dec.tapped, pastes: pastes.take() };
    const answers = readerAnswer(dec.latestCard, dec.picks, d.draft, earlier);
    const mine: OnItsWay = { text: words, after: lastN, at: Date.now() };
    d.setDraft("");
    dec.setTapped(NO_TAPS);
    // Said without picking anything, the decision is still yours to make.
    if (Object.keys(dec.shown).length || asking >= 0) dec.setQueued({ entry: dec.latest, picks: dec.shown, text: words, how: "sent" });
    // A command leaves no words of yours in the log to wait for.
    if (!/^\/[\w:-]+(\s|$)/.test(words)) setPending((s) => [...s, mine]);
    setAnsweringQ(null);
    pinned.current = true;
    // The next can be written and sent meanwhile; it goes after this one.
    busy.current = false;
    try {
      const how = await inOrder(agent.id, () => sayToLead(agent, words, t?.turnEndedAt));
      dec.setQueued((q) => (q.text === words ? { ...q, how } : q));
      if (answers) recordResolved({ id: agent.id, name: lead.title, card: dec.latestCard, earlier, prompt: null }, answers);
    } catch (err) {
      // It didn't go: what you wrote and picked is back, before anything typed since.
      setPending((s) => s.filter((m) => m !== mine));
      dec.setQueued({ entry: -1, picks: {}, text: "", how: "sent" });
      dec.setTapped(before.tapped);
      d.setDraft([before.draft, draftFor(agent.id)].filter((x) => x.trim()).join("\n"));
      pastes.put(before.pastes);
      flash(`Couldn't send it: ${err instanceof Error ? err.message : String(err)}`, 6000);
    }
  };

  // Taken back off the queue, with what was held for it held again.
  const takeBack = (q: Queued, edit: boolean) => {
    const lines = splitHeld((line ?? []).find((x) => x.id === q.id)?.text ?? "").lines;
    unqueue(agent.id, q.id);
    setPending((s) => s.filter((m) => m.text !== q.text));
    if (!assistant) void holdLines(agent.id, lines);
    box.current?.focus();
    if (!edit) return flash("Removed your queued message", 8000, { label: "Undo", run: () => void inOrder(agent.id, () => sayToLead(agent, q.text)).catch(() => d.setDraft([draftFor(agent.id), q.text].filter((x) => x.trim()).join("\n"))) });
    d.setDraft(d.draft.trim() ? `${q.text}\n\n${d.draft}` : q.text);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, picking: boolean) => {
    if (picking || e.nativeEvent.isComposing) return;
    if (e.key === "Escape" && (pastes.peek || answeringQ || answerText(dec.picks, ""))) {
      e.preventDefault();
      e.stopPropagation();
      if (pastes.peek) pastes.closePeek();
      else (dec.setTapped(NO_TAPS), setAnsweringQ(null));
    } else if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) void send();
    }
  };

  const days = dayLabels(items);
  const starts = useMemo(() => runStarts(items), [items]);
  const unpicked = dec.showQueued ? 0 : (dec.latestCard?.asks.filter((a) => a.options.length && !(dec.shown as Record<number, string>)[a.n]).length ?? 0);
  // The live card, once later lines have pushed it up.
  const above = unpicked > 0 && !(lastItem?.kind === "pet" && lastItem.n === dec.latest);
  const waits = activity === "prompt" || unpicked > 0 || asking >= 0 || earlier.length > 0;
  const status: AvatarStatus = waits ? "calling" : working ? "working" : "idle";
  const tapped = answerText(dec.picks, "");
  const placeholder = blocked
    ? blocked
    : answeringQ && asking >= 0
      ? `Your answer: ${answeringQ}`
      : tapped
        ? "Add a note to your answers, or just send"
        : assistant
          ? "Ask what's waiting, or hand it something to start"
          : "Ask about any project, or hand one some work";
  const sendsWhen = down ? "Not connected. It sends once you're back" : working || agent.status === "running" ? "Queued. It sends when this turn ends" : prompted ? "Queued. It sends once the prompt is answered" : "Queued. It goes in a moment";

  return (
    <section className="chat talk" style={tintVars(lead.pet)} aria-label={assistant ? "Chat with the assistant" : "Chat with every project's top lead"}>
      <LeadHead lead={lead} agent={agent} status={status} />
      <div
        className="chat-log"
        ref={log}
        role="log"
        aria-label="Conversation"
        tabIndex={-1}
        onScroll={(e) => {
          const el = e.currentTarget;
          // Only you scrolling up lets go of the bottom, not the log growing or narrowing.
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 || (pinned.current && el.scrollTop >= top.current);
          top.current = el.scrollTop;
          setBehind(el.scrollHeight - el.scrollTop - el.clientHeight > 240);
          if (pinned.current) setMissed(false);
        }}
      >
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
          {(t || view.kind === "empty") && !screenAsk && !items.length && !sent.length && !queue.length && (
            <div className="chat-empty talk-start">
              <p>{assistant ? "Quick answers about every project, on every machine. Longer work, it starts as a task." : "One lead over every project. Ask it anything, or hand it work to pass on."}</p>
              <div className="talk-starters">
                {STARTERS.map((q) => (
                  <button key={q} type="button" className="btn btn-sm" disabled={!!blocked} onClick={() => void send(q)}>
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          {items.map((it) => (
            <ChatLine
              key={it.key}
              item={it}
              lead={lead}
              day={days.get(it.key)}
              first={starts.has(it.key)}
              fresh={fresh(it.key)}
              reply={it.kind === "pet" ? replyOf(it.n) : undefined}
              onAnswer={it.kind === "pet" && it.n === asking ? (q) => (setAnsweringQ(q), box.current?.focus()) : undefined}
              entries={entries}
            />
          ))}
          {going.map((m) => (
            <div key={m.at} className="chat-say is-me is-sending">
              <div className="chat-bubble">
                <SentBody text={m.text} from={agent.id} />
              </div>
            </div>
          ))}
          <LeadPrompt lead={lead} agent={agent} ask={screenAsk} waits={activity === "prompt"} />
          {working && <Typing lead={lead} first={!lastIsPet} since={agent.status === "running" ? agent.status_changed_at : null} />}
          {queue.map((q) => (
            <div key={q.id} className="chat-say is-me is-queued">
              <div className="chat-bubble">
                <SentBody text={q.text} from={agent.id} />
              </div>
              <p className="talk-queued" role="status">
                {q.sending ? "Sending…" : sendsWhen}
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
        {(behind || missed) && (
          <div className="talk-latest-at">
            <button type="button" className="rd-latest" onClick={toLatest}>
              ↓ {missed ? "New reply" : "Latest"}
            </button>
          </div>
        )}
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
        {above && (
          <button type="button" className="talk-above" onClick={() => showReply(dec.latest)}>
            {unpicked === 1 ? "1 decision is" : `${unpicked} decisions are`} waiting on you<span>Show ↑</span>
          </button>
        )}
        {earlier.length > 0 && (
          <OpenDecisions
            open={earlier}
            onShow={showReply}
            picked={(u) => answersFor(d.draft, u.quote)}
            onAnswer={(u, n, letter) => {
              d.setDraft(answerFor(d.draft, u.quote, n, letter));
              box.current?.focus();
            }}
            onDismiss={dec.dismiss}
          />
        )}
        <form
          className="chat-compose"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          {(tapped || pastes.list.length > 0 || pastes.note) && (
            <div className="talk-carries">
              {tapped && (
                <span className="rd-picked" title={tapped}>
                  <span className="rd-picked-text">{tapped}</span>
                  <button type="button" className="link-btn" onClick={() => dec.setTapped(NO_TAPS)} aria-label="Clear the answers">
                    ×
                  </button>
                </span>
              )}
              <PasteChips box={pastes} onFocusBox={() => box.current?.focus()} />
            </div>
          )}
          <Attached draft={d.draft} from={agent.id} onRemove={(token) => (d.setDraft(withoutToken(d.draft, token)), box.current?.focus())} />
          <ReplyBox box={box} root={root} text={d.draft} caret={d.caret} composer label={`Message ${assistant ? "the assistant" : "the top lead"}`} onType={d.type} onCaret={d.setCaret} onPaste={pastes.onPaste} onKeyDown={onKey} placeholder={placeholder} />
          {agent.status === "running" && !said && !gate.lost ? (
            <StopButton agent={agent} />
          ) : (
            <button type="submit" className="btn chat-send" disabled={!said || !!blocked} title={blocked ?? "↵ sends, ⇧↵ starts a new line"}>
              {agent.status === "running" || down ? "Queue" : "Send"}
            </button>
          )}
        </form>
      </div>
    </section>
  );
}

/** It's working: its dots, and after a while for how long. */
function Typing({ lead, first, since }: { lead: LeadEntry; first: boolean; since: number | null }) {
  const now = useNow(since !== null);
  const s = since === null ? 0 : Math.floor((now - since) / 1000);
  return (
    <div className={`chat-say is-pet${first ? "" : " is-more"}`} role="status">
      <SayAvatar lead={lead} first={first} />
      <div className="chat-bubble talk-typing">
        <span className="chat-typing" aria-label={`${lead.title} is working`}>
          <i />
          <i />
          <i />
        </span>
        {s >= 10 && <span aria-hidden>{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`}</span>}
      </div>
    </div>
  );
}
