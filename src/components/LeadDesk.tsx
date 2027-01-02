// A project's lead as a desk (S149), not a thread to read. At the top, the
// lead's one line on where things stand, with its age, beside what the app
// knows is true now. Then what needs you, one question at a time. Around it,
// the project's work, live, and a fold of what the lead did. What you say to
// each other is under the questions, and only that: its replies to events are
// in the log.
import { useEffect, useMemo, useRef, useState } from "react";
import { useLeadActs } from "../nebula/leadActions";
import { markLeadSeen, noteReply } from "../nebula/leadCalls";
import { lastReply, type LeadEntry } from "../nebula/leadChat";
import { answerWords, closedQuestions, spokenAnswer } from "../nebula/leadDesk";
import { sayToLead } from "../nebula/leadDeskActions";
import { noteDesk, useDeskRecord, waitingOnYou } from "../nebula/leadDeskStore";
import { unlogged } from "../nebula/deskSends";
import { useHandLine } from "../nebula/leadHandLine";
import { leadLog } from "../nebula/leadLog";
import { sentLines } from "../nebula/leadLogGroups";
import { digest } from "../nebula/leadDigest";
import { worktreeName } from "../nebula/branches";
import { openAsks } from "../nebula/leadOpenAsks";
import { draftFor, filesFor } from "../nebula/drafts";
import { COMMAND } from "../nebula/leadWaiting";
import { MISSING, pastesBlock, pastesFor, withPastes } from "../nebula/pastes";
import { copyingBlock } from "../nebula/sendFiles";
import { chatItems, deskTalk, leadActivity, readsScreen, runStarts } from "../nebula/projectChat";
import { prWord } from "../nebula/stages";
import { flash, getState, useAppState } from "../nebula/store";
import { inOrder } from "../nebula/talkSends";
import type { Agent } from "../nebula/types";
import { ChatLine, type ReplyBits } from "./ChatLines";
import { ago, answerItem, DeskQuestions, pickWords, Receipt, useDeskItems, type DeskItem, type Said } from "./DeskQuestions";
import { DeskLog } from "./DeskLog";
import { useSendGate } from "./reader/OfflineCard";
import { cardAbout, DeskWork, openCard, useDeskWork } from "./DeskWork";
import { tintVars, type AvatarStatus } from "./LeadAvatar";
import { LeadHead, LeadPrompt } from "./LeadHead";
import { useFileWait } from "./ReaderAttach";
import { LeadComposer } from "./LeadComposer";
import { TalkFace } from "./TalkHello";
import { TalkBody, TalkLatest, TalkPane, Typing, useDots } from "./TalkParts";
import { ThreadTabs } from "./ThreadTabs";
import { PasteChips, SentBody, toHtml, useDraft, usePasteBox, useTranscript, Where } from "./reader";
import { useScreenAsk } from "./useScreenAsk";
import { useTalkFold } from "./useTalkFold";
import { useTalkFollow } from "./useTalkFollow";
import "./leadDesk.css";
import "./leadTalk.css";
import "./talkSide.css";

/** Its replies are only read here: what it asks is over the talk. */
const READ: ReplyBits = { live: false, sent: false, picks: {}, onPick: () => {} };

export function LeadDesk({ lead, agent }: { lead: LeadEntry; agent: Agent }) {
  const state = useAppState();
  const acts = useLeadActs();
  const record = useDeskRecord(agent.id);
  const t = useTranscript(agent);
  const entries = t?.entries;
  const reply = useMemo(() => lastReply(entries), [entries]);
  const wt = state.worktrees[agent.worktree_id];
  const listed = lead.listedAs ?? lead.projectId!;
  const queued = state.queue[agent.id]?.length ?? 0;

  useEffect(() => noteDesk(agent.id, entries), [agent.id, entries]);
  useEffect(() => {
    if (t) noteReply(agent.id, reply);
  }, [t, reply, agent.id]);
  useEffect(() => {
    if (reply) markLeadSeen(getState().agents[agent.id] ?? agent, reply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply?.n, reply?.at, agent.id]);

  const { open } = useMemo(() => waitingOnYou(record, queued > 0), [record, queued]);
  const asks = useMemo(() => (lead.acts ? openAsks(agent.id, lead.projectId, state, acts) : []), [lead.acts, lead.projectId, agent.id, state, acts]);
  const items = useDeskItems(open, asks);
  const work = useDeskWork(listed);
  const hand = useHandLine(agent, lead.acts);

  const chat = useMemo(() => chatItems(entries ?? [], { leadId: agent.id, name: (id) => state.agents[id]?.name }), [entries, agent.id, state.agents]);
  const { talk, notes } = useMemo(() => deskTalk(chat), [chat]);
  const did = useMemo(() => leadLog(entries ?? [], record.did, notes, record.desk, (id) => state.agents[id]?.name), [entries, record, notes, state.agents]);
  const lines = useMemo(() => sentLines(entries ?? [], record.did), [entries, record.did]);
  const main = useMemo(() => Object.values(state.worktrees).find((w) => w.project_id === wt?.project_id && w.is_main), [state.worktrees, wt?.project_id]);
  // When you last wrote to it, for what has happened since.
  const wrote = useMemo(() => talk.reduce<number | null>((at, it) => (it.kind === "me" ? it.at * 1000 : at), null), [talk]);

  // What you sent, shown at once, until the log has it.
  const [pending, setSent] = useState<{ text: string; after: number; at: number }[]>([]);
  const sent = useMemo(() => unlogged(pending, entries), [pending, entries]);
  const lastN = entries?.length ? entries[entries.length - 1].n : -1;
  useEffect(() => {
    if (sent.length < pending.length) setSent(sent);
  }, [sent, pending.length]);

  const screenAsk = useScreenAsk(agent, readsScreen({ status: agent.status, replied: !!reply }));
  const activity = leadActivity({ status: agent.status, queued, sending: sent.length, onScreen: !!screenAsk });
  const working = activity === "working";
  // It's answering you, not working through events.
  const answering = working && (sent.length > 0 || talk[talk.length - 1]?.kind === "me");
  const status: AvatarStatus = activity === "prompt" || items.length ? "calling" : working ? "working" : "idle";

  // What you and the lead said last, shown without asking; what you say next
  // adds below it.
  const log = useRef<HTMLDivElement>(null);
  const { items: shown, hidden, showAll } = useTalkFold(talk, !!t, log);
  const starts = useMemo(() => runStarts(shown), [shown]);
  const mineLast = sent.length > 0 || talk[talk.length - 1]?.kind === "me";
  const dots = useDots(answering, mineLast);

  const input = useRef<HTMLTextAreaElement>(null);
  const d = useDraft(agent, input);
  const pastes = usePasteBox(agent.id, d, input);
  const fileWait = useFileWait(agent.id);
  const outgoing = withPastes(d.draft.trim(), pastes.list);
  const focusInput = () => input.current?.focus({ preventScroll: true });
  useEffect(() => {
    if (t && !items.length && document.activeElement === document.body) focusInput();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!t]);
  // The question that's open, and the receipt of the last one answered.
  const [chosen, setChosen] = useState<string | null>(null);
  const current = items.find((it) => it.key === chosen) ?? items[0];
  const [receipt, setReceipt] = useState<Said | null>(null);
  const [going, setGoing] = useState(0);
  const answerOne = async (it: DeskItem, pick: string) => {
    const at = items.indexOf(it);
    const next = it === current ? (items[at + 1] ?? items[at - 1]) : current;
    let mine: Said | null = null;
    const took = (words: string) => {
      setReceipt((mine = { name: it.name, words }));
      setChosen(next?.key ?? null);
      if (!next) focusInput();
    };
    // A question leaves the desk as you answer it, so its receipt comes then
    // too; an ask stays until it's carried out, and the last receipt with it.
    const before = receipt;
    if (it.question) took(pickWords(it, pick));
    setGoing((n) => n + 1);
    const words = await inOrder(agent.id, () => answerItem(agent, it, pick));
    setGoing((n) => n - 1);
    if (words === null) {
      // Unless another has gone since.
      setReceipt((now) => (now === mine ? before : now));
      if (it.question) setChosen(it.key);
      return false;
    }
    if (!it.question) took(words);
    return true;
  };
  // "Cart retries, B": words that name a question answer it, and a letter
  // alone the one that's open, so neither reaches the lead without its name.
  const spoken = useMemo(() => {
    // An answer sends only a pick. Never lose a file or turn a message
    // with attachments into approval for a merge or archive.
    if (fileWait || d.files.length || pastes.list.length) return null;
    const named = items.map((item) => ({ name: item.name, options: item.q.options, item }));
    return spokenAnswer(named, d.words, named.find((x) => x.item === current));
  }, [items, d.words, d.files.length, pastes.list.length, fileWait, current]);
  const checking = useRef(false);
  const submit = async () => {
    if (!outgoing || blocked || checking.current || draftFor(agent.id) !== d.draft) return;
    const wait = pastesBlock(pastes.list) ?? copyingBlock(agent.id);
    if (wait) return flash(wait, 4000);
    if (pastes.list.length) {
      checking.current = true;
      const saved = await pastes.check();
      checking.current = false;
      if (!saved) return flash(MISSING, 6000);
      if (draftFor(agent.id) !== d.draft || pastesFor(agent.id) !== pastes.list || copyingBlock(agent.id)) return;
    }
    const carried = pastes.take();
    d.setDraft("");
    const restore = () => {
      d.setDraft([d.draft, draftFor(agent.id)].filter(Boolean).join("\n"), [...new Set([...d.files, ...filesFor(agent.id)])]);
      pastes.put(carried);
    };
    if (spoken) {
      if (!(await answerOne(spoken.q.item, spoken.pick))) restore();
      return;
    }
    const mine = { text: outgoing, after: lastN, at: Date.now() };
    follow.sending(input.current);
    // A command leaves no message in the log to match against.
    if (!COMMAND.test(outgoing)) setSent((s) => [...s, mine]);
    try {
      const how = await inOrder(agent.id, () => sayToLead(agent, outgoing, t?.turnEndedAt));
      if (how === "queued") flash(`${lead.title} is busy; it gets your message when its turn ends.`);
    } catch (err) {
      setSent((s) => s.filter((m) => m !== mine));
      restore();
      flash(`Couldn't send it: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const fact = (about: string) => {
    const c = cardAbout(work.cards, about);
    if (!c) return <span className="desk-about">{about}</span>;
    return (
      <button type="button" className="link-btn desk-about" onClick={() => openCard(c, state.agents)} title={`Open ${c.branch}`}>
        {about}
        {c.pr && ` ${prWord(c.pr)}`}
      </button>
    );
  };
  // As many lines as it will be sent (leadDigest.ts).
  const held = useMemo(() => digest(record.held).length, [record.held]);
  const now = record.desk.now;
  const asleep = !agent.alive && !working;
  // With everything answered, a line from before your last answer is about
  // questions that are gone: the desk says so itself until the lead speaks.
  const answeredAt = Math.max(0, ...Object.values(record.sent).map((s) => s.at / 1000), ...closedQuestions(record.desk).map((q) => q.seq[0]));
  const clear = !!t && !items.length && activity !== "prompt" && (!now || answeredAt >= now.at || !!receipt);
  // A question holds the page; without one the talk has it.
  const asked = items.length > 0 || activity === "prompt";
  const { lost, blocked } = useSendGate(agent, false, queued);
  const says = lost ? "Out of reach" : state.link.state !== "connected" ? "Reconnecting" : activity === "prompt" ? "Waiting on a prompt" : working ? "Working" : items.length ? "Needs your answer" : asleep ? "Asleep until needed" : "Ready";
  // It opens on what needs you, at the top; once you've said something, it follows the talk.
  const follow = useTalkFollow(log, { ready: !!t, count: talk.length + sent.length, version: [shown, sent.length, dots, items, current, receipt, going, clear, now, work.facts, hand?.text, working, screenAsk], from: asked ? "top" : "end" });

  return (
    <section className="chat talk desk" data-drop-session={`a:${agent.id}`} style={tintVars(lead.pet)} aria-label={`${lead.name}'s lead`}>
      <ThreadTabs />
      <LeadHead lead={lead} agent={agent} status={status} state={says} hand={hand?.text} />
      <Where.Provider value={{ from: agent.id, root: wt?.path ?? "", prUrl: work.cards.find((c) => c.pr)?.pr?.url ?? null, turnEndedAt: t?.turnEndedAt ?? null, run: false }}>
        <TalkBody asked={asked} ready={!!t}>
          <div className="talk-main">
            <div className="chat-log" ref={log} tabIndex={-1} onScroll={follow.onScroll}>
              <div className="talk-col">
                <header className="desk-brief" data-rows>
                  {!asked && <TalkFace key="face" lead={lead} />}
                  {/* Small over a question, and the page's own line without one. */}
                  {clear ? (
                    <p key="clear" className="desk-now is-big">No questions for you right now.</p>
                  ) : now ? (
                    <p key={`${asked}:${now.text}`} className={`desk-now${asked ? "" : " is-big"}`}>
                      <span dangerouslySetInnerHTML={{ __html: toHtml(now.text, true) }} />{" "}
                      <span className="desk-when" title={new Date(now.at * 1000).toLocaleString()}>
                        {ago(now.at)}
                      </span>
                    </p>
                  ) : t && !asked ? (
                    <p key="new" className="desk-now is-big">Ask about {lead.name}, or give it work.</p>
                  ) : null}
                  {/* With no question left to be over, it's under what the desk says. */}
                  {receipt && !going && !items.length && <Receipt key={`did:${receipt.name}`} {...receipt} />}
                  {hand?.trouble && <p className="desk-hand" data-hop>{hand.text}</p>}
                </header>
                <LeadPrompt lead={lead} agent={agent} ask={screenAsk} waits={activity === "prompt"} />
                {!t && !screenAsk && <p className="desk-reading">Reading what the lead has said…</p>}
                <DeskQuestions agent={agent} items={items} it={current} onShow={setChosen} receipt={receipt} onAnswer={answerOne} fact={fact} />
                {asked && <div className="desk-gap" data-still aria-hidden />}
                <div className="desk-talk" data-rows aria-live="polite" aria-label={`You and ${lead.title}`}>
                  {hidden > 0 && (
                    <button type="button" className="link-btn talk-earlier" onClick={showAll}>
                      {hidden} earlier {hidden === 1 ? "message" : "messages"}
                    </button>
                  )}
                  {shown.map((it) => (
                    <ChatLine key={it.key} item={it} lead={lead} day={undefined} first={starts.has(it.key)} reply={READ} entries={entries} />
                  ))}
                  {sent.map((m) => (
                    <div key={m.at} className="chat-say is-me is-sending">
                      <div className="chat-bubble">
                        <SentBody text={m.text} from={agent.id} fold={`${agent.id}:${m.at}`} />
                      </div>
                    </div>
                  ))}
                  {dots && <Typing lead={lead} first since={agent.status === "running" ? agent.status_changed_at : null} />}
                </div>
              </div>
              <TalkLatest follow={follow} />
            </div>
            <div className="talk-foot">
              {spoken && (
                <p className="desk-spoken" role="status">
                  Answers <b>{spoken.q.name}</b>: {answerWords(spoken.q, spoken.pick)}
                </p>
              )}
              {(pastes.list.length > 0 || pastes.note) && (
                <div className="talk-carries">
                  <PasteChips box={pastes} onFocusBox={focusInput} />
                </div>
              )}
              <LeadComposer
                agent={agent} root={wt?.path ?? ""} context={t?.context} talk={talk}
                asked={asked} pending={!!sent.length || !!queued}
                box={input} d={d} pastes={pastes}
                label={`Message ${lead.title}`}
                placeholder={current ? `Ask ${lead.name}'s lead, give it work, or say "${current.name}${current.q.options.length ? ", A" : ": …"}"` : `Ask ${lead.name}'s lead, or give it work`}
                blocked={blocked ?? fileWait} outgoing={outgoing}
                action={spoken ? "Answer" : agent.status === "running" ? "Queue" : "Send"}
                onSend={() => void submit()}
              />
            </div>
          </div>
          <TalkPane label="Work in this project" facts={work.facts.map((f) => f.text).join(" · ")}>
            <DeskWork projectId={listed} work={work} lead={agent} />
            <DeskLog id={listed} log={did} lines={lines} main={main && worktreeName(main)} since={wrote} />
            {held > 0 && (
              <p className="desk-held" data-lane="held" title="Routine updates don't wake the lead. They go to it, a line per thread, with the next thing it has to act on, or your next message.">
                {held} routine {held === 1 ? "update" : "updates"} held for its next wake
              </p>
            )}
          </TalkPane>
        </TalkBody>
      </Where.Provider>
    </section>
  );
}
