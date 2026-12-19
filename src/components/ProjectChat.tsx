import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { markLeadSeen, noteReply, openLeadChat, useChatLead, useLeadCalls, useLeadReply } from "../nebula/leadCalls";
import { lastReply, QUIET, turnReplies, type LeadEntry } from "../nebula/leadChat";
import { chatItems, chatPreview, leadActivity, liveReply, readsScreen, runStarts, splitAsks } from "../nebula/projectChat";
import { draftFor, keepDraft } from "../nebula/drafts";
import { enqueue } from "../nebula/queue";
import { useScreenAsk } from "./useScreenAsk";
import { useLanded } from "../nebula/prwatch";
import { answersSaid, answerText, readCard } from "../nebula/replycard";
import { flash, getState, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { LeadAvatar, tintVars, type AvatarStatus } from "./LeadAvatar";
import { useTranscript, Where } from "./reader";
import { ChatLine, dayLabels, SayAvatar, type ReplyBits } from "./ChatLines";
import { LeadDesk } from "./LeadDesk";
import { LeadHead, LeadPrompt } from "./LeadHead";

// Chat with a lead (S29). A project's lead opens as its desk (LeadDesk.tsx);
// the top lead, over every project, is a chat: your messages on the right,
// its replies on the left in its colour, its round face (S30) beside the
// first of each run, and the app's [observatory] lines as small event lines.
// A reply is set as the Read view sets one (a card with decisions to tap,
// Needs you and its verdict, or prose), so the lead is answered the same way.

/** The tint a lead's row and chat are drawn in, as the `--t` they read. */
const tintStyle = (lead: LeadEntry) => tintVars(lead.pet);

/** A lead's chat row: at the top of its project's threads, or "All
 *  projects" at the top of the projects list for the top lead. */
export function ChatRow({ lead }: { lead: LeadEntry }) {
  const reply = useLeadReply(lead.agentId);
  const mine = useMemo(() => [lead], [lead]);
  const call = useLeadCalls(mine)[lead.agentId] ?? QUIET;
  const on = useChatLead()?.agentId === lead.agentId;
  // Stuck on a prompt only its terminal can answer.
  const prompt = useAppState().agents[lead.agentId]?.status === "needs_feedback";
  const top = lead.projectId === null;
  const name = top ? lead.name : `Chat with ${lead.name}`;
  const why = prompt ? "Waiting on a prompt in its terminal" : call.why === "ask" ? `${call.count === 1 ? "A question" : `${call.count} questions`} for you` : call.why === "unread" ? "An unread reply" : null;
  return (
    <button
      type="button"
      className={`chat-row${top ? " is-top" : ""}${call.calling || prompt ? " is-calling" : ""}${on ? " is-on" : ""}`}
      style={tintStyle(lead)}
      onClick={() => openLeadChat(lead.agentId)}
      aria-current={on ? "page" : undefined}
      title={`${name}: ${top ? "the top lead, over every project" : `${lead.name}'s lead`}${lead.model ? ` (${lead.model})` : ""}.${why ? ` ${why}.` : ""}`}
    >
      <LeadAvatar pet={lead.pet} size={32} className="chat-row-pet" />
      <span className="chat-row-txt">
        <span className="chat-row-name">{name}</span>
        <span className="chat-row-sub">{chatPreview(reply?.text) || (top ? "Ask about any project" : `Ask ${lead.name}, or give it a task`)}</span>
      </span>
      {prompt ? (
        <span className="chat-badge is-prompt" aria-label={why ?? undefined}>
          !
        </span>
      ) : (
        call.calling && (
          <span className="chat-badge" aria-label={why ?? undefined}>
            {call.count}
          </span>
        )
      )}
    </button>
  );
}

/** A project's lead as its face (S30) in the project's header, with a dot when it has
 *  something for you (a new reply, an open ask, or a prompt only its
 *  terminal can answer). A click opens its chat, as ⌘L does. */
export function LeadPetButton({ lead }: { lead: LeadEntry }) {
  const mine = useMemo(() => [lead], [lead]);
  const call = useLeadCalls(mine)[lead.agentId] ?? QUIET;
  const on = useChatLead()?.agentId === lead.agentId;
  const prompt = useAppState().agents[lead.agentId]?.status === "needs_feedback";
  const why = prompt ? "Waiting on a prompt in its terminal" : call.why === "ask" ? `${call.count === 1 ? "A question" : `${call.count} questions`} for you` : call.why === "unread" ? "An unread reply" : null;
  const label = `Chat with ${lead.where ? lead.title : lead.name}${why ? `: ${why.toLowerCase()}` : ""}`;
  return (
    <button
      type="button"
      className={`lead-pet-btn${(call.calling && !call.seen) || prompt ? " is-calling" : ""}${on ? " is-on" : ""}`}
      style={tintStyle(lead)}
      onClick={() => openLeadChat(lead.agentId)}
      aria-label={label}
      aria-pressed={on}
      title={`${label} (⌘L)${lead.model ? `\nThe project's lead, on ${lead.model}.` : ""}`}
    >
      <LeadAvatar pet={lead.pet} size={26} />
      {(call.calling || prompt) && <span className={`lead-pet-dot${prompt ? " is-prompt" : ""}`} aria-hidden />}
    </button>
  );
}

/** A lead, in place of the terminal column's thread: a project's as its
 *  desk (S149), the top lead as a chat. */
export function ProjectChat({ lead }: { lead: LeadEntry }) {
  const state = useAppState();
  const agent = state.agents[lead.agentId];
  if (!agent) return null;
  return lead.projectId === null ? <Chat key={agent.id} lead={lead} agent={agent} /> : <LeadDesk key={agent.id} lead={lead} agent={agent} />;
}

function Chat({ lead, agent }: { lead: LeadEntry; agent: Agent }) {
  const state = useAppState();
  const t = useTranscript(agent);
  const entries = t?.entries;
  const reply = useMemo(() => {
    const last = lastReply(entries);
    return last && { ...last, turn: turnReplies(entries) };
  }, [entries]);
  const wt = state.worktrees[agent.worktree_id];

  // Opening the chat (or a reply landing while it's open) is seeing it.
  useEffect(() => {
    if (t) noteReply(agent.id, reply);
  }, [t, reply, agent.id]);
  useEffect(() => {
    if (reply) markLeadSeen(getState().agents[agent.id] ?? agent, reply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply?.n, reply?.at, agent.id]);

  // What you sent, shown at once, until the log has it.
  const [sent, setSent] = useState<{ text: string; after: number }[]>([]);
  const lastN = entries?.length ? entries[entries.length - 1].n : -1;
  useEffect(() => {
    if (!entries) return;
    setSent((s) => s.filter((m) => !entries.some((e) => e.kind === "you" && e.n > m.after && e.text.trim() === m.text)));
  }, [entries]);

  const items = useMemo(() => chatItems(entries ?? [], { leadId: agent.id, name: (id) => state.agents[id]?.name }), [entries, agent.id, state.agents]);

  // What was said when the chat opened sits still; replies after it fade in.
  const known = useRef<Set<string> | null>(null);
  if (t && !known.current) known.current = new Set(items.map((it) => it.key));
  const fresh = (key: string) => !!known.current && !known.current.has(key);

  // The latest reply while nothing you said follows it: its decisions take
  // taps, sent with whatever you type.
  const latest = useMemo(() => {
    let n = -1;
    for (const it of items) n = it.kind === "pet" ? it.n : it.kind === "me" ? -1 : n;
    return n;
  }, [items]);
  // The reply whose decisions take taps; a later update without any leaves
  // them live.
  const live = useMemo(() => liveReply(items, (text) => readCard(text).asks.length > 0), [items]);
  const [tapped, setTapped] = useState<{ entry: number; picks: Record<number, string>; sent: boolean }>({ entry: -1, picks: {}, sent: false });
  const picks = tapped.entry === live ? tapped.picks : {};
  const pick = (n: number, letter: string) => setTapped({ entry: live, picks: { ...picks, [n]: picks[n] === letter ? "" : letter }, sent: false });
  // What you answered each earlier reply with, read from your next message.
  const answered = useMemo(() => {
    const out: Record<number, Record<number, string>> = {};
    let asked = -1;
    for (const it of items) {
      if (it.kind === "pet") asked = readCard(it.text).asks.length ? it.n : asked;
      else if (it.kind === "me" && asked >= 0) {
        out[asked] = answersSaid(it.text);
        asked = -1;
      }
    }
    return out;
  }, [items]);
  const latestText = useMemo(() => {
    const it = items.find((x) => x.kind === "pet" && x.n === latest);
    return it?.kind === "pet" ? it.text : undefined;
  }, [items, latest]);
  const latestVerdict = useMemo(() => (latestText ? readCard(latestText).verdict : null), [latestText]);
  const landed = useLanded(wt?.path, latestVerdict);
  const latestThread = useMemo(() => (entries && latest >= 0 ? { n: latest, entries } : undefined), [entries, latest]);
  const liveThread = useMemo(() => (entries && live >= 0 ? { n: live, entries } : undefined), [entries, live]);
  const prompted = agent.status === "needs_feedback";
  const replyOf = (n: number): ReplyBits => {
    const own = n === latest ? { landed, thread: latestThread } : {};
    if (n !== live) return { live: false, sent: true, picks: answered[n] ?? {}, onPick: pick, ...own };
    const gone = tapped.entry === live && tapped.sent;
    return { live: !gone && !prompted, sent: gone, picks, onPick: pick, ...own, thread: liveThread };
  };
  // The question on the lead's screen, to answer here: the prompt it waits
  // on, or before its first turn one its hooks can't report (whether to
  // trust a new folder).
  const screenAsk = useScreenAsk(agent, readsScreen({ status: agent.status, replied: items.some((it) => it.kind === "pet") }));

  const queued = state.queue[agent.id]?.length ?? 0;
  const activity = leadActivity({ status: agent.status, queued, sending: sent.length, onScreen: !!screenAsk });
  const working = activity === "working";
  // Kept at the bottom as things land, unless you've scrolled up to read.
  const log = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = log.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [items.length, sent.length, working, t]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus({ preventScroll: true }), [agent.id]);

  const say = (text: string) => (keepDraft(agent.id, text), input.current && (input.current.value = text));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const typed = input.current?.value.trim() ?? "";
    const words = answerText(picks, typed);
    if (!words) return;
    say("");
    const was = tapped;
    if (Object.values(picks).some(Boolean)) setTapped({ entry: live, picks, sent: true });
    pinned.current = true;
    const mine = { text: words, after: lastN };
    setSent((s) => [...s, mine]);
    setAnsweringQ(null);
    try {
      const how = await enqueue(getState().agents[agent.id] ?? agent, words, { stay: true, turnEndedAt: t?.turnEndedAt });
      if (how === "queued") flash(`${lead.title} is busy; it gets your message when its turn ends.`);
    } catch (err) {
      setSent((s) => s.filter((m) => m !== mine));
      setTapped(was);
      say([typed, draftFor(agent.id)].filter(Boolean).join(" "));
      flash(`Couldn't send it: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const days = dayLabels(items);
  const starts = useMemo(() => runStarts(items), [items]);
  const lastIsPet = items.length > 0 && items[items.length - 1].kind === "pet" && !sent.length;
  // A question the lead passed on to you in its latest reply, unanswered.
  const openAsk = latestText !== undefined && !sent.length && splitAsks(latestText).asks.length > 0;
  const status: AvatarStatus = activity === "prompt" || openAsk ? "calling" : working ? "working" : "idle";
  // Answer on a lead's question: the box says what you're answering.
  const [answeringQ, setAnsweringQ] = useState<string | null>(null);
  const answerAsk = (q: string) => {
    setAnsweringQ(q);
    input.current?.focus();
  };

  return (
    <section className="chat" style={tintStyle(lead)} aria-label="Chat with every project's top lead">
      <LeadHead lead={lead} agent={agent} status={status} />
      <div
        className="chat-log"
        ref={log}
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        <Where.Provider value={{ from: agent.id, root: wt?.path ?? "", prUrl: null, turnEndedAt: t?.turnEndedAt ?? null, run: false }}>
          {!t && !screenAsk && <p className="chat-empty">Reading the lead's thread…</p>}
          {t && !screenAsk && !items.length && !sent.length && <p className="chat-empty">Nothing said yet. Say hello, or give it a task.</p>}
          {items.map((it) => (
            <ChatLine
              key={it.key}
              item={it}
              lead={lead}
              day={days.get(it.key)}
              first={starts.has(it.key)}
              fresh={fresh(it.key)}
              reply={it.kind === "pet" ? replyOf(it.n) : undefined}
              onAnswer={it.kind === "pet" && it.n === latest && !sent.length ? answerAsk : undefined}
            />
          ))}
          {sent.map((m, i) => (
            <div key={`sent${i}`} className="chat-say is-me is-sending">
              <div className="chat-bubble">{m.text}</div>
            </div>
          ))}
          <LeadPrompt lead={lead} agent={agent} ask={screenAsk} waits={activity === "prompt"} />
          {working && (
            <div className={`chat-say is-pet${lastIsPet ? " is-more" : ""}`}>
              <SayAvatar lead={lead} first={!lastIsPet} />
              <div className="chat-bubble">
                <span className="chat-typing" aria-label={`${lead.title} is working`}>
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            </div>
          )}
        </Where.Provider>
      </div>
      <form className="chat-compose" onSubmit={(e) => void submit(e)} autoComplete="off">
        <input
          ref={input} key={agent.id} defaultValue={draftFor(agent.id)} onChange={(e) => keepDraft(agent.id, e.target.value)}
          placeholder={
            answeringQ && openAsk
              ? `Your answer: ${answeringQ}`
              : !tapped.sent && Object.values(picks).some(Boolean)
              ? "Add a note to your answers, or just Send"
              : "Ask about any project, or hand one some work"
          }
          aria-label={`Message ${lead.title}`}
          spellCheck
        />
        <button type="submit" className="btn chat-send">
          {agent.status === "running" ? "Queue" : "Send"}
        </button>
      </form>
    </section>
  );
}
