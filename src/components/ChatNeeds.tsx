import { useState } from "react";
import { isAway, sendCard, showCard, useOuts } from "../nebula/answerSend";
import { useBatches } from "../nebula/batch";
import { holdOn, holdText } from "../nebula/budgetHold";
import { useHolds } from "../nebula/budget";
import { plainPreview } from "../nebula/readerTurns";
import { askingNow, leadAsksNow, recheck, type Waiting } from "../nebula/decisions";
import { deadEnd } from "../nebula/dispatchPolicy";
import { draftStale, NO_ANSWER, outgoing, staleIn, withDraft, withPicks } from "../nebula/inboxAnswers";
import { stripHidden } from "../nebula/hiddenChars";
import { useWaitingNow } from "../nebula/laterStore";
import { onLeadCard } from "../nebula/leadWaiting";
import { claimSend, releaseSend } from "../nebula/sendClaims";
import { flash, getState, setState, useAppState } from "../nebula/store";
import { decisionKey } from "../nebula/waiting";
import { QuickAnswer } from "./QuickAnswer";
import { answerIn, setAnswer, useAnswers } from "./useAnswers";

function AnswerHere({ w, open }: { w: Waiting; open: () => void }) {
  const [answers] = useAnswers();
  const [busy, sending] = useState(false);
  const id = w.agent.id;
  const current = answers[id];
  const a = onLeadCard(w, current ?? NO_ANSWER);
  const card = w.card;
  if (w.prompt) return <QuickAnswer agent={w.agent} compact onOpen={open} onPicked={() => recheck([id])} />;
  if (!card || draftStale(card, w.n, a) || staleIn(card, w.n, a).length || Object.keys(a.back).length || !card.asks.length)
    return <button type="button" className="link-btn" onClick={open}>Review earlier or changed questions in Decisions →</button>;
  const text = outgoing([], a);
  async function send() {
    if (!card || !text.trim() || !claimSend(id)) return;
    sending(true);
    let handed = false;
    try {
      const latest = w.lead ? await leadAsksNow(w.agent) : await askingNow(w.agent);
      const agent = getState().agents[id];
      if (!latest || !agent || agent.archived || agent.session_id !== w.agent.session_id ||
          latest.n !== w.n || JSON.stringify(latest.card?.asks) !== JSON.stringify(card.asks) ||
          answerIn(id) !== current || isAway(id, decisionKey(id, w))) {
        recheck([id]);
        flash("Question changed or unavailable. Review it before sending.");
        return;
      }
      const receipt = sendCard(w, a, text);
      handed = true;
      const result = await receipt;
      if (result.phase === "sent" || result.phase === "queued") flash(w.agent.name + " · " + result.phase);
    } catch { flash("Couldn't confirm delivery. Check Decisions."); }
    finally {
      if (!handed) releaseSend(id);
      sending(false);
    }
  }
  return <>
    {card.asks.map(q => <div key={q.n}>
      <p>{q.n}. {plainPreview(q.text)}</p>
      <div className="plan-examples">{q.options.map(o =>
        <button key={o.letter} type="button" disabled={busy} aria-pressed={a.picks[q.n] === o.letter}
          onClick={() => setAnswer(id, () => withPicks(a, card, w.n, { ...a.picks, [q.n]: a.picks[q.n] === o.letter ? "" : o.letter }))}>
          {o.letter} · {o.label}{o.detail && " — " + o.detail}</button>)}</div>
    </div>)}
    <textarea rows={2} aria-label={"Answer " + w.agent.name} placeholder="Or answer in your own words" disabled={busy}
      value={a.draft} onChange={e => { const v = stripHidden(e.target.value).text; setAnswer(id, () => withDraft(a, card, w.n, v)); }} />
    <div className="ct-row">
      <button type="button" className="link-btn" onClick={open}>Full context</button>
      <button type="button" className="btn btn-sm" disabled={busy || !text.trim()} onClick={() => void send()}>{busy ? "Sending…" : "Send answer"}</button>
    </div>
  </>;
}

export function ChatNeeds({ close }: { close: () => void }) {
  const [selected, expand] = useState("");
  const state = useAppState();
  const batches = useBatches();
  const held = useHolds();
  const { now } = useWaitingNow();
  useOuts();
  const questions = (now ?? []).filter(w => !isAway(w.agent.id, decisionKey(w.agent.id, w)));
  const alerts = batches.flatMap(b => b.dismissed ? [] : b.tasks.flatMap(t => {
    if (t.done || t.cancelled || t.state === "cancelled") return [];
    const hold = holdOn(t, held);
    const prerequisite = b.tasks.find(x => x.id === t.policy?.after);
    const why = hold ? holdText(hold) : t.state === "failed" || t.state === "blocked" ? t.note || t.state
      : t.state === "pending" && deadEnd(t, b.tasks) ? "Prerequisite missing or cancelled"
      : t.state === "pending" && prerequisite && !t.policy?.verified && !prerequisite.done && prerequisite.agentId &&
        state.agents[prerequisite.agentId]?.status === "finished" ? "Check off “" + prerequisite.text + "” first"
      : t.agentId && state.agents[t.agentId]?.status === "terminated" ? "Thread stopped"
      : t.checkIssue !== "Waiting for merge" ? t.checkIssue : undefined;
    return why ? [{ t, why }] : [];
  }));
  const focus = questions.find(w => decisionKey(w.agent.id, w) === selected);
  return <>
    <p>Questions and blocked work. Routine waits stay on the board.</p>
    {!alerts.length && !questions.length && <p>{now ? "Nothing needs you right now." : "Checking questions…"}</p>}
    <div className="ct-results">
      {(focus ? [focus] : questions).map(w => {
        const key = decisionKey(w.agent.id, w);
        return <article className="ct-record" key={key}>
          <small>{state.projects[state.worktrees[w.agent.worktree_id]?.project_id]?.name}</small>
          <div className="ct-row">
            <strong>{w.agent.name}</strong>
            <button type="button" className="link-btn" aria-expanded={selected === key} onClick={() => expand(selected === key ? "" : key)}>{selected === key ? "All questions" : "Answer"}</button>
          </div>
          {selected === key ? <AnswerHere w={w} open={() => { close(); showCard(w.agent.id); }} />
            : <p>{w.prompt ? "Waiting at a terminal prompt" : plainPreview(w.card?.asks[0]?.text || w.said)}</p>}
        </article>;
      })}
      {!focus && alerts.map(({ t, why }) => <article className="ct-record" key={t.id}>
        <strong>{t.text}</strong><p>{why}</p>
      </article>)}
    </div>
    <button type="button" className="link-btn" onClick={() => { close(); setState({view: "dispatch"}); }}>Review Dispatch →</button>
  </>;
}
