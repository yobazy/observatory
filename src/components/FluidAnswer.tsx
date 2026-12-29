// Use Decisions' drafts, freshness checks and delivery confirmation. A
// background question should never borrow the foreground conversation's box.
import { useState } from "react";
import { answerText } from "../nebula/replycard";
import { getState, flash } from "../nebula/store";
import { askingNow, leadAsksNow, recheck } from "../nebula/decisions";
import { NO_ANSWER, standing, draftStale, staleIn, withDraft, withPicks } from "../nebula/inboxAnswers";
import { onLeadCard } from "../nebula/leadWaiting";
import { askHash } from "../nebula/askVersions";
import { isAway, sendCard, showCard, useOuts } from "../nebula/answerSend";
import { claimSend, releaseSend } from "../nebula/sendClaims";
import { decisionKey, type Waiting } from "../nebula/waiting";
import { goToThread } from "../nebula/workspaceStore";
import { answerIn, setAnswer, useAnswers } from "./useAnswers";
import { QuickAnswer } from "./QuickAnswer";

export function FluidAnswer({ w }: { w: Waiting }) {
  const [all] = useAnswers();
  const [checking, wait] = useState(false);
  const [error, fail] = useState("");
  const { agent, card, n } = w;
  const id = agent.id;
  const out = useOuts()[id];
  const current = all[id];
  const a = onLeadCard(w, current ?? NO_ANSWER);
  const text = answerText(a.picks, a.draft);
  const key = decisionKey(id, w);
  const pending = isAway(id, key);
  if (w.prompt) return <QuickAnswer agent={agent} compact onOpen={() => goToThread(id)} />;
  if (!card || !card.asks.length || w.earlier.length || staleIn(card, n, a).length || draftStale(card, n, a) || Object.keys(a.back).length)
    return <button onClick={() => showCard(id)}>Review related questions in Decisions ↗</button>;

  async function send() {
    if (!text || checking || pending || !claimSend(id)) return;
    wait(true);
    fail("");
    let handed = false;
    try {
      const latest = w.lead ? await leadAsksNow(agent) : await askingNow(agent);
      const same = latest?.n === n && latest.card && latest.card.asks.length === card!.asks.length &&
        latest.card.asks.every((ask, i) => askHash(ask) === askHash(card!.asks[i]));
      const fresh = same && latest.card ? standing(card, n, a, { n, card: latest.card }) : "moved";
      const now = getState().agents[id];
      if (!now || now.archived || now.session_id !== agent.session_id || now.status !== agent.status ||
          now.status_changed_at !== agent.status_changed_at || typeof fresh === "string" || fresh.length ||
          current !== answerIn(id) || isAway(id, key) || getState().queue[id]?.length) {
        recheck([id]);
        fail("The question or draft changed. Review it before sending.");
        return;
      }
      const result = sendCard(w, a, text);
      handed = true;
      const h = await result;
      if (h.phase === "sent") flash("Answer received by " + agent.name);
      else if (h.phase === "queued") flash("Queued for " + agent.name);
      else fail(h.why ?? "Delivery is unconfirmed. Check Decisions before retrying.");
    } catch (e) {
      fail(String(e));
    } finally {
      if (!handed) releaseSend(id);
      wait(false);
    }
  }
  return <fieldset className="flow-answer" disabled={checking || pending}>
    {card.asks.map((q) => <div key={q.n}>
      <p>{q.n}. {q.text}</p>
      {q.options.map((o) => <button key={o.letter} aria-pressed={a.picks[q.n] === o.letter}
        onClick={() => {
          const picks = { ...a.picks };
          if (picks[q.n] === o.letter) delete picks[q.n];
          else picks[q.n] = o.letter;
          fail("");
          setAnswer(id, () => withPicks(a, card, n, picks));
        }}>{o.letter} · {o.label}{o.detail && " — " + o.detail}</button>)}
    </div>)}
    <textarea aria-label={"Answer " + agent.name} rows={2} placeholder="Or answer in your own words" value={a.draft}
      onChange={(e) => { fail(""); setAnswer(id, () => withDraft(a, card, n, e.target.value)); }} />
    <button className="flow-action" disabled={!text.trim() || !!error} onClick={() => void send()}>
      {checking ? "Checking…" : pending ? "On its way" : "Send to " + agent.name}
    </button>
    {(error || out?.why) && <p role="alert">{error || out?.why}</p>}
  </fieldset>;
}
