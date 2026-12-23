// A project's lead as a desk (S149), not a thread to read. At the top, the
// lead's one line on where things stand, with its age, beside what the app
// knows is true now. Then what needs you, one question at a time. Around it,
// the project's work, live, and a fold of what the lead did. What you say to
// each other is under the questions, and only that: its replies to events are
// in the log.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useLeadActs } from "../nebula/leadActions";
import { markLeadSeen, noteReply } from "../nebula/leadCalls";
import { lastReply, type LeadEntry } from "../nebula/leadChat";
import { answerWords, closedQuestions, spokenAnswer } from "../nebula/leadDesk";
import { sayToLead } from "../nebula/leadDeskActions";
import { noteDesk, useDeskRecord, waitingOnYou } from "../nebula/leadDeskStore";
import { lastExchange, talkFrom, unlogged } from "../nebula/deskSends";
import { useHandLine } from "../nebula/leadHandLine";
import { leadLog } from "../nebula/leadLog";
import { openAsks } from "../nebula/leadOpenAsks";
import { draftFor, keepDraft } from "../nebula/drafts";
import { chatItems, deskTalk, leadActivity, readsScreen, runStarts } from "../nebula/projectChat";
import { prWord } from "../nebula/stages";
import { relativeTime } from "../nebula/status";
import { flash, getState, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { ChatLine, openThread, SayAvatar } from "./ChatLines";
import { ago, answerItem, DeskQuestions, useDeskItems, type DeskItem, type Said } from "./DeskQuestions";
import { cardAbout, DeskWork, openCard, useDeskWork } from "./DeskWork";
import { Group } from "./Group";
import { tintVars, type AvatarStatus } from "./LeadAvatar";
import { LeadHead, LeadPrompt } from "./LeadHead";
import { toHtml, useTranscript, Where } from "./reader";
import { useScreenAsk } from "./useScreenAsk";
import "./leadDesk.css";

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
  const log = useMemo(() => leadLog(entries ?? [], record.did, notes, record.desk, (id) => state.agents[id]?.name), [entries, record, notes, state.agents]);

  // What you sent, shown at once, until the log has it.
  const [pending, setSent] = useState<{ text: string; after: number }[]>([]);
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

  const [earlier, setEarlier] = useState(false);
  // What you and the lead said last, shown without asking. It stays put while
  // the desk is open: what you say next adds below it.
  const anchor = useRef<string | null | undefined>(undefined);
  if (t && anchor.current === undefined) anchor.current = talk[lastExchange(talk)]?.key ?? null;
  const from = earlier ? 0 : talkFrom(talk, anchor.current ?? null);
  const shown = talk.slice(from);
  const starts = useMemo(() => runStarts(shown), [shown]);
  // Said while the desk is open: it fades in, and is brought into view.
  const known = useRef<Set<string> | null>(null);
  if (t && !known.current) known.current = new Set(talk.map((it) => it.key));
  const end = useRef<HTMLDivElement>(null);
  const said = useRef(0);
  useLayoutEffect(() => {
    const n = talk.length + sent.length;
    if (said.current && n > said.current) end.current?.scrollIntoView({ block: "nearest" });
    if (t) said.current = n;
  }, [talk.length, sent.length, t]);

  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(() => draftFor(agent.id));
  const say = (text: string) => (keepDraft(agent.id, text), setTyped(text));
  const focusInput = () => input.current?.focus({ preventScroll: true });
  useEffect(() => {
    if (t && !items.length && document.activeElement === document.body) focusInput();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!t]);
  // The question that's open, and the receipt of the last one answered.
  const [chosen, setChosen] = useState<string | null>(null);
  const current = items.find((it) => it.key === chosen) ?? items[0];
  const [receipt, setReceipt] = useState<Said | null>(null);
  const answerOne = async (it: DeskItem, pick: string) => {
    const at = items.indexOf(it);
    const next = it === current ? (items[at + 1] ?? items[at - 1]) : current;
    const words = await answerItem(agent, it, pick);
    if (words === null) return false;
    setReceipt({ name: it.name, words });
    setChosen(next?.key ?? null);
    if (!next) focusInput();
    return true;
  };
  // "Cart retries, B": words that name a question answer it, and a letter
  // alone the one that's open, so neither reaches the lead without its name.
  const spoken = useMemo(() => {
    const named = items.map((item) => ({ name: item.name, options: item.q.options, item }));
    return spokenAnswer(named, typed, named.find((x) => x.item === current));
  }, [items, typed, current]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const words = typed.trim();
    if (!words) return;
    say("");
    if (spoken) {
      if (!(await answerOne(spoken.q.item, spoken.pick))) say(words);
      return;
    }
    const mine = { text: words, after: lastN };
    setSent((s) => [...s, mine]);
    try {
      const how = await sayToLead(agent, words, t?.turnEndedAt);
      if (how === "queued") flash(`${lead.title} is busy; it gets your message when its turn ends.`);
    } catch (err) {
      setSent((s) => s.filter((m) => m !== mine));
      say([words, draftFor(agent.id)].filter(Boolean).join(" "));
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
  const now = record.desk.now;
  const asleep = !agent.alive && !working;
  // With everything answered, a line from before your last answer is about
  // questions that are gone: the desk says so itself until the lead speaks.
  const answeredAt = Math.max(0, ...Object.values(record.sent).map((s) => s.at / 1000), ...closedQuestions(record.desk).map((q) => q.seq[0]));
  const clear = !!t && !items.length && activity !== "prompt" && (!now || answeredAt >= now.at || !!receipt);

  return (
    <section className="chat desk" style={tintVars(lead.pet)} aria-label={`${lead.name}'s lead`}>
      <LeadHead lead={lead} agent={agent} status={status} />
      <Where.Provider value={{ from: agent.id, root: wt?.path ?? "", prUrl: work.cards.find((c) => c.pr)?.pr?.url ?? null, turnEndedAt: t?.turnEndedAt ?? null, run: false }}>
        <div className="desk-body">
          <div className="desk-main">
            <header className="desk-brief">
              {clear ? (
                <p className="desk-now">Nothing needs you from the lead.</p>
              ) : now ? (
                <p className="desk-now" dangerouslySetInnerHTML={{ __html: toHtml(now.text, true) }} />
              ) : (
                t && items.length > 0 && <p className="desk-now is-unsaid">The lead needs a decision from you.</p>
              )}
              <p className="desk-facts">
                {now && !clear && <span title={new Date(now.at * 1000).toLocaleString()}>Lead, {ago(now.at)}</span>}
                {working ? <span>The lead is working</span> : asleep ? <span title="It wakes when you answer, or when something needs it">Asleep until needed</span> : null}
                {work.facts.map((f) => (
                  <span key={f.text} className={f.tone && `tone-${f.tone}`}>
                    {f.text}
                  </span>
                ))}
              </p>
              {hand && <p className={`desk-hand${hand.trouble ? " is-trouble" : ""}`}>{hand.text}</p>}
            </header>
            <LeadPrompt lead={lead} agent={agent} ask={screenAsk} waits={activity === "prompt"} />
            {!t && !screenAsk && <p className="desk-reading">Reading what the lead has said…</p>}
            <DeskQuestions agent={agent} items={items} it={current} onShow={setChosen} receipt={receipt} onAnswer={answerOne} fact={fact} />
            {(talk.length > 0 || sent.length > 0) && (
              <div className="desk-talk" aria-live="polite" aria-label={`You and ${lead.title}`}>
                {from > 0 && (
                  <button type="button" className="link-btn desk-earlier" onClick={() => setEarlier(true)}>
                    {from} earlier {from === 1 ? "message" : "messages"}
                  </button>
                )}
                {shown.map((it) => (
                  <ChatLine
                    key={it.key}
                    item={it}
                    lead={lead}
                    day={undefined}
                    first={starts.has(it.key)}
                    fresh={!!known.current && !known.current.has(it.key)}
                    reply={{ live: false, sent: false, picks: {}, onPick: () => {} }}
                    entries={entries}
                  />
                ))}
                {sent.map((m, i) => (
                  <div key={`sent${i}`} className="chat-say is-me is-sending">
                    <div className="chat-bubble">{m.text}</div>
                  </div>
                ))}
                {answering && (
                  <div className="chat-say is-pet">
                    <SayAvatar lead={lead} first />
                    <div className="chat-bubble">
                      <span className="chat-typing" aria-label={`${lead.title} is answering`}>
                        <i />
                        <i />
                        <i />
                      </span>
                    </div>
                  </div>
                )}
                <div ref={end} />
              </div>
            )}
          </div>
          <aside className="desk-side" aria-label="Work in this project">
            <DeskWork projectId={listed} work={work} lead={agent} />
            {log.length > 0 && (
              <Group id={`desk.${listed}.log`} title="What the lead did" items={log} limit={8} folded className="desk-lane desk-log">
                {(rows) =>
                  rows.map((r) => {
                    const thread = r.thread && state.agents[r.thread] && !state.agents[r.thread].archived ? r.thread : null;
                    const body = (
                      <>
                        <span className="desk-log-at">{relativeTime(r.at)}</span>
                        <span>
                          {r.text}
                          {r.by && <span className="desk-log-by"> · {r.by}</span>}
                        </span>
                      </>
                    );
                    return thread ? (
                      <button key={r.key} type="button" className={`desk-log-row is-${r.kind}`} onClick={() => openThread(thread)} title="Open its thread">
                        {body}
                      </button>
                    ) : (
                      <div key={r.key} className={`desk-log-row is-${r.kind}`}>
                        {body}
                      </div>
                    );
                  })
                }
              </Group>
            )}
            {record.held.length > 0 && (
              <p className="desk-held" title="Routine updates don't wake the lead. They go to it with the next thing it has to act on, or your next message.">
                {record.held.length} routine {record.held.length === 1 ? "update" : "updates"} held for its next wake
              </p>
            )}
          </aside>
        </div>
      </Where.Provider>
      <form className="chat-compose desk-compose" onSubmit={(e) => void submit(e)} autoComplete="off">
        {spoken && (
          <p className="desk-spoken" role="status">
            Answers <b>{spoken.q.name}</b>: {answerWords(spoken.q, spoken.pick)}
          </p>
        )}
        <input ref={input} value={typed} onChange={(e) => say(e.target.value)} placeholder={current ? `Ask ${lead.name}'s lead, give it work, or say "${current.name}${current.q.options.length ? ", A" : ": …"}"` : `Ask ${lead.name}'s lead, or give it work`} aria-label={`Message ${lead.title}`} spellCheck />
        <button type="submit" className="btn chat-send">
          {spoken ? "Answer" : agent.status === "running" ? "Queue" : "Send"}
        </button>
      </form>
    </section>
  );
}
