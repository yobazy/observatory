// What the reply box needs beyond its draft (useDraft.ts): its long pastes,
// what you sent before (for ↑), whether a reply mid-turn steers or stops
// the turn first, the permission prompts answered from here, and a prompt
// turned down with your own words.
import { useMemo, useState, type RefObject } from "react";
import { answeredOf, noteAnswered, type Answered } from "../../nebula/approvals";
import { stripHidden } from "../../nebula/hiddenChars";
import { promptHistory } from "../../nebula/promptHistory";
import { steers } from "../../nebula/steer";
import { flash } from "../../nebula/store";
import type { Queued } from "../../nebula/queue";
import type { Choice, Question } from "../../nebula/screen";
import type { Entry } from "../../nebula/transcript";
import type { Agent } from "../../nebula/types";
import { sayInstead, useAnswered } from "./Answered";
import { usePasteBox } from "./Pastes";
import type { Draft } from "./useDraft";

export function useReply(o: {
  agent: Agent;
  thread: string;
  entries: Entry[];
  d: Draft;
  box: RefObject<HTMLTextAreaElement | null>;
  question: Question | null;
  onPick: (c: Choice) => void;
  atPrompt: boolean;
  queue: Queued[] | undefined;
}) {
  const { agent, thread, entries } = o;
  const pastes = usePasteBox(agent.id, o.d, o.box);
  const history = useMemo(() => promptHistory(entries), [entries]);
  // Mid-turn: working, and not just held at its prompt for its subagents.
  const working = agent.status === "running" && !o.atPrompt;
  const interrupts = !steers(agent.kind);
  const [lit, setLit] = useState(false);
  const answered = useAnswered(thread);
  // Each answered prompt goes after the entry that was last when it was.
  const answeredAt = useMemo(() => {
    const at = new Map<number, Answered[]>();
    for (const a of answered) at.set(a.after, [...(at.get(a.after) ?? []), a]);
    return at;
  }, [answered]);
  const lastN = () => (entries.length ? entries[entries.length - 1].n : -1);
  const onChoice = (c: Choice) => {
    if (o.question) noteAnswered(thread, answeredOf(o.question, c, lastN(), Date.now()));
    o.onPick(c);
  };
  const onDecline = (c: Choice, words: string) => {
    if (o.question) noteAnswered(thread, answeredOf(o.question, c, lastN(), Date.now(), words));
    o.onPick(c);
    sayInstead(agent, words).catch(() => {
      // It's still asking: the words wait in the box rather than land in it.
      o.d.setDraft(o.d.draft.trim() ? `${o.d.draft.trimEnd()}\n${words}` : words);
      flash(`${agent.name} is still asking, so your words didn't go. They're in the reply box.`, 6000);
    });
  };
  /** A quote for the reply, without characters you can't see; what went
   *  joins the box's note. */
  const clean = (quote: string) => {
    const { text, removed } = stripHidden(quote);
    pastes.noteRemoved(removed);
    return text;
  };
  return { pastes, history, working, interrupts, lit, setLit, answeredAt, onChoice, onDecline, clean };
}
