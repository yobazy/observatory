// The desk's line on who carries out what a lead asks for (leadHand.ts
// `handWords`), from what this app sees now: the lead's machine, what its
// server last said, and the lead's record.
import { useEffect, useState } from "react";
import { handOf, isMine, recordOf, watchHands } from "./leadBook";
import { wordsQueued } from "./leadActRunner";
import { handWords, mayAct } from "./leadHand";
import { readHands, useHands } from "./leadHandNote";
import { OWN_THREAD } from "./ownThread";
import { machineWords } from "./launchRoom";
import { useAppState } from "./store";
import type { Agent } from "./types";
import { IS_WEB } from "../web/platform";

const LOOK_MS = 5_000;

/** "since 23:15", with the day once it's another. */
export function sinceWords(ms: number, now = Date.now()): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date(now).toDateString() ? time : `${at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

/** Null until it's known, and in a thread's own window: the main one is who
 *  acts, and says so. `acts`: the lead has a card here. */
export function useHandLine(agent: Agent, acts: boolean): { text: string; trouble: boolean } | null {
  const s = useAppState();
  const hands = useHands();
  const [, look] = useState(0);
  // A server that stops says nothing: time passing is what shows it.
  useEffect(() => {
    void readHands();
    const off = watchHands(() => look((n) => n + 1));
    const t = setInterval(() => look((n) => n + 1), LOOK_MS);
    return () => (off(), clearInterval(t));
  }, []);
  const machine = s.machineOf[agent.id] ?? null;
  const reach = !machine || s.hubs[machine]?.state === "connected";
  const hand = hands[machine ?? ""] ?? handOf(agent.id) ?? null;
  const record = recordOf(agent.id);
  // A page doesn't act for leads, so it can't say who does when its server
  // doesn't; nor can an app for a lead it has no card for.
  if (OWN_THREAD) return null;
  if (!(reach && mayAct(hand, agent.id)) && (IS_WEB || !acts || (reach && !record))) return null;
  const here = machineWords(s, null).replace(/^this/, "This");
  const facts = {
    leadId: agent.id,
    here,
    machine: machine ?? here,
    reach,
    mine: isMine(agent.id),
    hand,
    holder: record?.holder ?? null,
    waits: agent.status !== "running" && wordsQueued(agent.id),
  };
  return handWords(facts, Date.now(), sinceWords);
}
