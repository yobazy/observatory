// A project's lead on Decide: the questions open on its desk, answered here
// as they are there (DeskQuestions.tsx), so an answer goes to its question
// and the lead that asked. It moves on once none is left.
import { useEffect, useMemo, useRef, useState } from "react";
import { leadAsksNow } from "../../nebula/decisions";
import { counts } from "../../nebula/home/counts";
import { getDesk, setDesk } from "../../nebula/home/desk";
import type { Row } from "../../nebula/home/queue";
import { openLeadChat } from "../../nebula/leadCalls";
import { goneFrom } from "../../nebula/leadWaiting";
import { claimSend, releaseSend } from "../../nebula/sendClaims";
import { flash, useAppState } from "../../nebula/store";
import { answerItem, DeskQuestions, deskItems, type DeskItem, type Said } from "../DeskQuestions";
import { LaterButton } from "./LaterButton";

export function DecideLead({ row, name, place, onLater, onDone }: { row: Pick<Row, "w" | "project">; name: string; place: string; onLater: (until: string) => void; onDone: () => void }) {
  const { w } = row;
  const { agent } = w;
  const { agents, machineOf } = useAppState();
  const questions = w.lead?.questions ?? [];
  // Its picks here are its own: another lead may have a question by the same name.
  const items = useMemo(() => deskItems(questions, [], agents).map((it) => ({ ...it, key: `${agent.id}:${it.key}` })), [w, agents]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Said | null>(null);
  const it = items.find((x) => x.key === chosen) ?? items[0];
  // Answered on its desk: no review of its own to time.
  useEffect(() => counts.show(null, null), [agent.id]);
  const up = useRef(true);
  useEffect(() => ((up.current = true), () => void (up.current = false)), []);

  const answer = async (item: DeskItem, pick: string): Promise<boolean> => {
    if (!claimSend(agent.id)) return flash(`Your last answer to ${agent.name} is still going`), false;
    try {
      // Its desk read again: it may have been answered or reworded since.
      const now = await leadAsksNow(agent);
      const n = questions.findIndex((q) => q.id === item.question!.id) + 1;
      if (now !== undefined && goneFrom(now, w, [{ n, q: item.question!, pick, note: "" }]).length) {
        flash(`${item.name} was answered or changed before your answer went, so it wasn't sent`, 6000);
        return false;
      }
      const words = await answerItem(agent, item, pick, true);
      if (words === null) return false;
      // You went on while it was on its way: the card up now is another.
      if (!up.current) return true;
      if (items.length > 1) return setReceipt({ name: item.name, words }), true;
      const { run } = getDesk();
      setDesk({ run: { ...run, sent: run.sent + 1 } });
      onDone();
      return true;
    } finally {
      releaseSend(agent.id);
    }
  };
  return (
    <article className="hub-card">
      <div className="hub-top">
        <p className="hub-where">
          {name}
          {machineOf[agent.id] && <span> on {machineOf[agent.id]}</span>}
        </p>
        <span className="hub-place">{place}</span>
      </div>
      <DeskQuestions agent={agent} items={items} it={it} onShow={setChosen} receipt={receipt} onAnswer={answer} fact={(about) => <span>{about}</span>} />
      <div className="hub-actions">
        <LaterButton onLater={onLater} />
        <button className="btn" onClick={() => openLeadChat(agent.id)}>
          Open its desk
        </button>
      </div>
    </article>
  );
}
