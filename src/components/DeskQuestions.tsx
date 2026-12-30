// What needs you on a lead's desk (S149): each open question by its name, one
// of them open at a time, answered in place. A name is what the lead and you
// both call it by, so it's the tab, the words you can say, and what your
// answer carries. Asks to merge or archive (S28), and the bigger tasks it
// suggests (S207), are answered the same way.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { answerWords, wordingOf, type DeskQuestion } from "../nebula/leadDesk";
import { answerQuestions, askContext, sayToLead } from "../nebula/leadDeskActions";
import type { AskAction } from "../nebula/leadActions";
import type { OpenAsk } from "../nebula/leadOpenAsks";
import { answerPlan, isPlan } from "../nebula/leadPlanRunner";
import type { PlanAsk } from "../nebula/leadPlans";
import { answerLeadAsk } from "../nebula/leadRunner";
import { DECLINE, type Ask } from "../nebula/replycard";
import { relativeTime } from "../nebula/status";
import { flash, getState, useAppState } from "../nebula/store";
import { turnedDown, turnedDownWords } from "../nebula/turnDown";
import type { Agent } from "../nebula/types";
import { yours } from "../nebula/workspacePlan";
import { AskRow, MoreContext } from "./CardAsks";
import { changeDraft, DraftPlan } from "./PlanDraft";
import { toHtml } from "./reader";

/** One thing to answer: a question, or an ask to merge or archive. */
export interface DeskItem {
  key: string;
  /** Changes when what it asks does, so a pick stays with its wording. */
  wording: string;
  name: string;
  q: Pick<DeskQuestion, "text" | "why" | "wait" | "about" | "options" | "pick">;
  /** Unix seconds. */
  askedAt: number;
  question?: DeskQuestion;
  ask?: OpenAsk;
}

const upper = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** A lead's questions and its asks as one list, the oldest first. */
export function useDeskItems(open: DeskQuestion[], asks: OpenAsk[]): DeskItem[] {
  const { agents } = useAppState();
  return useMemo(() => deskItems(open, asks, agents), [open, asks, agents]);
}

export function deskItems(open: DeskQuestion[], asks: OpenAsk[], agents: Record<string, Agent>): DeskItem[] {
  const items: DeskItem[] = open.map((q) => ({ key: q.id, wording: wordingOf(q), name: q.name, q, askedAt: q.askedAt, question: q }));
  for (const a of asks) {
    const { ask } = a;
    if (ask.kind === "plan") {
      items.push(planItem(a, ask));
      continue;
    }
    const thread = ask.what === "archive" ? (agents[ask.agentId]?.name ?? ask.agentId) : "";
    const merge = ask.what === "merge";
    items.push({
      key: a.key,
      wording: a.key,
      name: merge ? `Merge #${ask.pr}` : `Archive ${thread}`,
      askedAt: a.at ?? 0,
      ask: a,
      q: {
        text: merge ? `Merge #${ask.pr}?` : `Archive ${thread}?`,
        why: ask.why,
        ...(merge ? { about: `#${ask.pr}` } : {}),
        options: [
          { letter: "A", label: `Yes, ${ask.what}`, detail: merge ? "It goes into the main branch now" : "The thread leaves your lists; its work stays" },
          { letter: "B", label: "No", detail: merge ? "It stays open, and the lead hears you said no" : "It stays where it is, and the lead hears you said no" },
        ],
      },
    });
  }
  return items.sort((x, y) => x.askedAt - y.askedAt);
}

/** A bigger task it suggests, or a step for one (leadPlans.ts). */
function planItem(a: OpenAsk, ask: PlanAsk): DeskItem {
  const step = ask.plan === "step";
  const what = step ? (yours({ id: "", ...ask.step }) ? "Your step" : "An agent's step") : "";
  return {
    key: a.key,
    wording: a.key,
    name: step ? `A step for ${ask.task}` : ask.name,
    askedAt: a.at ?? 0,
    ask: a,
    q: {
      text: step ? `Add a step to ${ask.task}: ${ask.step.text}` : `Start ${ask.name} as a bigger task?`,
      ...(step ? { why: [what, ask.before ? `, before “${ask.before}”` : "", ". ", ask.why ?? ""].join("").trim() } : {}),
      options: [
        { letter: "A", label: "Add it", detail: step ? "It goes in the plan" : "It goes under its project, with this plan. Nothing is sent to an agent yet" },
        { letter: "B", label: "Change…", detail: "Change it first, then add it" },
        { letter: "C", label: "No thanks", detail: "Nothing changes, and the lead hears you said no" },
      ],
    },
  };
}

/** What you've picked on each question, kept while the app runs so it
 *  survives going to look at a thread. */
const picks = new Map<string, { wording: string; pick: string }>();

export const pickWords = (it: DeskItem, pick: string) => (turnedDown(pick) ? turnedDownWords(turnedDown(pick)!) : answerWords(it.q, pick));

/** Words that went ahead of a no that didn't, by question. */
const told = new Map<string, string>();

/** An ask takes a yes or a no, and leaves the desk with it, even when the lead
 *  couldn't be told (leadActions.ts). So your words go first: if they don't go,
 *  the question and they stay. Any later try doesn't say them twice. */
export async function noWithWords(key: string, words: string, say: (words: string) => Promise<unknown>, answer: () => Promise<unknown>) {
  if (words && told.get(key) !== words) {
    await say(words);
    told.set(key, words);
  }
  await answer();
  told.delete(key);
}

/** Send an answer. Resolves to what was said, or null when it didn't go.
 *  `once`: the question stays till it's gone (answerQuestions). */
export async function answerItem(agent: Agent, it: DeskItem, pick: string, once = false): Promise<string | null> {
  const words = pickWords(it, pick);
  try {
    if (it.question) await answerQuestions(agent, [{ q: it.question, pick, note: "" }], { once });
    else if (it.ask) {
      const { n, ask, at } = it.ask;
      const plan = isPlan(it.ask) ? it.ask : null;
      // Asked still, until the dialog adds it.
      if (plan && pick === "B") return picks.delete(it.key), changeDraft(agent.id, it.key), null;
      const project = getState().worktrees[agent.worktree_id]?.project_id ?? null;
      const answer = () => (plan ? answerPlan(agent.id, project, plan, pick === "A" ? plan.ask : null) : answerLeadAsk(agent.id, n, ask as AskAction, pick === "A", at));
      await noWithWords(it.key, pick.length > 1 && pick !== DECLINE ? `${it.name}: ${pick}` : "", (text) => sayToLead(agent, text), answer);
    }
    picks.delete(it.key);
    return words;
  } catch (e) {
    flash(`Your answer to ${it.name} didn't go: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

export function DeskQuestions({
  agent,
  items,
  fact,
  it,
  onShow,
  receipt,
  onAnswer,
}: {
  agent: Agent;
  items: DeskItem[];
  /** The one that's open, and opening another. */
  it: DeskItem | undefined;
  onShow: (key: string) => void;
  /** What you just answered, left where it was until you answer another. */
  receipt: Said | null;
  /** Sends an answer; false when it didn't go. */
  onAnswer: (it: DeskItem, pick: string) => Promise<boolean>;
  /** The live state of what a question is about: "#128 · checks failing". */
  fact: (about: string) => ReactNode;
}) {
  const [, redraw] = useState(0);
  // Which one is on its way: the next can be answered meanwhile.
  const [sending, setSending] = useState<string | null>(null);
  const busy = !!it && sending === it.key;
  const plate = useRef<HTMLElement>(null);
  const at = it ? items.indexOf(it) : 0;
  const had = it && picks.get(it.key);
  // Reworded under your pick: it doesn't go, and the question says so.
  const changed = !!had && had.wording !== it.wording;
  const pick = had && !changed ? had.pick : "";

  // Until the lead's turn is over: one that ends without asking again can be asked twice.
  const asking = !!it?.question?.unclear && (!!it.question.onItsWay || agent.status === "running");

  const focusPlate = () => requestAnimationFrame(() => plate.current?.focus({ preventScroll: true }));
  const show = (key: string) => {
    onShow(key);
    focusPlate();
  };
  // The keys start on the question, so a letter and ↵ answer it.
  useEffect(() => plate.current?.focus({ preventScroll: true }), []);

  if (!it) return null;

  const setPick = (p: string) => {
    picks.set(it.key, { wording: it.wording, pick: p });
    redraw((n) => n + 1);
  };
  const send = async (p = pick) => {
    if (!p || busy) return;
    // It leaves as something answered, not as one you looked past.
    if (plate.current) plate.current.dataset.leave = "answered";
    setSending(it.key);
    const went = onAnswer(it, p);
    if (items.length > 1) focusPlate();
    if (!(await went) && plate.current) delete plate.current.dataset.leave;
    setSending((k) => (k === it.key ? null : k));
  };
  const step = (by: number) => items.length > 1 && show(items[(at + by + items.length) % items.length].key);
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    const option = e.key.length === 1 ? it.q.options.find((o) => o.letter === e.key.toUpperCase()) : undefined;
    if (option) setPick(option.letter);
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") step(e.key === "ArrowRight" ? 1 : -1);
    else if (e.key === "Enter" && e.target === plate.current) {
      // ↵ takes the lead's pick, and ↵ again sends it.
      if (pick) void send();
      else if (it.q.pick) setPick(it.q.pick);
      else return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // A yes or no to merge or archive says what it's about.
  const { question } = it;
  const onContext = question && (() => void askContext(agent, question).catch((e) => flash(`Couldn't ask: ${e instanceof Error ? e.message : String(e)}`)));

  const ask: Ask = {
    n: 1,
    text: it.q.text,
    options: it.q.options.map((o) => ({ ...o, label: upper(o.label), ...(o.detail ? { detail: upper(o.detail) } : {}) })),
  };
  // The tab above says its name, unless there's only this one.
  const named = items.length === 1 && it.name.toLowerCase() !== it.q.text.replace(/[?.!]+$/, "").toLowerCase();
  return (
    <section className="desk-needs" data-rows aria-label={`${items.length} ${items.length === 1 ? "question" : "questions"} for you`}>
      {receipt && <Receipt key={receipt.name} {...receipt} over />}
      {items.length > 1 && (
        <div className="desk-names" data-rows role="tablist" aria-label="Questions by name">
          {items.map((x) => {
            const p = picks.get(x.key);
            const on = x.key === it.key;
            return (
              <button
                key={x.key}
                type="button"
                role="tab"
                aria-selected={on}
                tabIndex={on ? 0 : -1}
                className={`desk-name${on ? " is-on" : ""}`}
                onClick={() => show(x.key)}
                onKeyDown={keys}
                title={x.q.text}
              >
                {x.name}
                {/* Its room is kept, so a pick doesn't move the names after it. */}
                <span className="desk-name-pick" aria-label={p && p.wording === x.wording ? `picked ${p.pick}` : undefined}>
                  {p && p.wording === x.wording ? (p.pick.length === 1 ? p.pick : "✓") : ""}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <article key={it.key} ref={plate} className="desk-plate" tabIndex={-1} onKeyDownCapture={(e) => e.key === "Escape" && e.target instanceof HTMLTextAreaElement && focusPlate()} onKeyDown={keys} aria-label={it.name}>
        <p className="desk-plate-top">
          {named && <b>{it.name}</b>}
          {it.askedAt > 0 && <span>Asked {ago(it.askedAt)}</span>}
          {it.q.about && fact(it.q.about)}
        </p>
        <h2 dangerouslySetInnerHTML={{ __html: toHtml(it.q.text, true) }} />
        {it.q.why && <p className="desk-why" dangerouslySetInnerHTML={{ __html: toHtml(it.q.why, true) }} />}
        {it.ask?.ask.kind === "plan" && <DraftPlan ask={it.ask.ask} />}
        {it.q.options.length > 0 ? (
          <AskRow bare from={agent.id} ask={ask} def={it.q.pick} changed={changed} live={!busy} sent={false} pick={pick} onPick={(_n, p) => setPick(p === pick ? "" : p)} onConfirm={() => void send()} onKept={focusPlate} noOwn={!!it.ask} onContext={onContext} asking={asking} />
        ) : (
          <OwnWords key={it.wording} value={pick} busy={busy} onSet={setPick} onSend={(v) => void send(v)} />
        )}
        {it.q.wait && <p className="desk-wait">Until you answer, {it.q.wait}</p>}
        <div className="desk-foot">
          {it.q.options.length > 0 && (
            <button type="button" className="btn chat-yes" disabled={!pick || busy} onClick={() => void send()}>
              {busy ? "Sending…" : pick ? `Confirm ${pick === DECLINE ? "none of these" : turnedDown(pick) ? "what to change" : pick.length === 1 ? pick : "your answer"}` : "Pick an answer"}
              {pick && !busy && <kbd aria-hidden>↵</kbd>}
            </button>
          )}
          {onContext && !it.q.options.length && <MoreContext asking={asking} disabled={busy} onAsk={onContext} />}
          {items.length > 1 && (
            <span className="desk-step">
              {at + 1} of {items.length}
              <kbd aria-hidden>←</kbd>
              <kbd aria-hidden>→</kbd>
            </span>
          )}
        </div>
      </article>
    </section>
  );
}

export interface Said {
  name: string;
  words: string;
}

/** "4m ago", or "just now". */
export function ago(seconds: number): string {
  const t = relativeTime(seconds * 1000);
  return t === "now" ? "just now" : `${t} ago`;
}

/** What you just said, in the question's own name. `over`: it's above the next one. */
export function Receipt({ name, words, over }: Said & { over?: boolean }) {
  return (
    <p className="desk-receipt" role="status" data-hop={over ? "" : undefined}>
      <span aria-hidden>✓</span> <b>{name}</b> {words}
    </p>
  );
}

/** A question only your own words answer. */
function OwnWords({ value, busy, onSet, onSend }: { value: string; busy: boolean; onSet: (v: string) => void; onSend: (v: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <form
      className="desk-own"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onSend(text.trim());
      }}
    >
      <input value={text} onChange={(e) => (setText(e.target.value), onSet(e.target.value.trim()))} placeholder="Your answer" aria-label="Your answer" spellCheck />
      <button type="submit" className="btn chat-yes" disabled={busy || !text.trim()}>
        Answer
      </button>
    </form>
  );
}
