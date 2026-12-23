// The pet's questions as they're answered: reads the thread of each one
// waiting, keeps what came back (petAsks.ts), and says once when it's there.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { withoutActions } from "./leadActions";
import { latestReply, readLog, useReplyChanges } from "./leadCalls";
import { answerTo, heard, keepAsks, loadAsks, settle, tuck, withAsk, type Asked } from "./petAsks";
import { petHears } from "./petHeard";
import { useAppState } from "./store";

export function usePetAsks(onAnswer: (asked: Asked) => void) {
  const { agents } = useAppState();
  const [asks, setAsks] = useState<Asked[]>(loadAsks);
  const say = useRef(onAnswer);
  say.current = onAnswer;
  useEffect(() => keepAsks(asks), [asks]);

  const waiting = useMemo(() => asks.filter((a) => !a.answer), [asks]);
  // Each waiting thread's place: read when one moves, and again a little
  // later, as a turn's last words can reach the log after it shows finished.
  const moved = [...new Set(waiting.map((a) => a.agentId))].map((id) => `${id}:${agents[id]?.status}:${agents[id]?.status_changed_at}`).join(" ");
  useEffect(() => {
    if (!waiting.length) return;
    let live = true;
    const read = async (last = false) => {
      for (const id of new Set(waiting.map((a) => a.agentId))) {
        const agent = agents[id];
        // Mid-turn, or stopped at a prompt on the way: what it said so far isn't the answer.
        if (!agent || agent.status === "running" || agent.status === "needs_feedback") continue;
        const log = await readLog(agent).catch(() => null);
        if (!log || !live) continue;
        // Its turn isn't over in the log: a line on the way ("Let me read…") isn't the answer, unless nothing more comes.
        if (log.turnEndedAt === null && !last) continue;
        for (const a of waiting) {
          const answer = a.agentId === id ? withoutActions(answerTo(log.entries, a) ?? "").trim() : "";
          if (!answer) {
            if (last && a.agentId === id && log.turnEndedAt !== null && !a.missed) setAsks((list) => list.map((x) => (x.at === a.at ? { ...x, missed: true } : x)));
            continue;
          }
          setAsks((list) => tuck(list.map((x) => (x.at === a.at ? { ...x, answer, answeredAt: Date.now(), missed: false } : x)), id));
          say.current({ ...a, answer });
        }
      }
    };
    void read();
    const again = [4_000, 20_000, 90_000].map((ms) => setTimeout(() => void read(ms > 10_000), ms));
    return () => {
      live = false;
      again.forEach(clearTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moved, waiting.length]);

  // An answer given in the chat counts here too.
  const calls = useReplyChanges();
  const now = useMemo(() => settle(asks, latestReply), [asks, calls]);
  const ask = useCallback((a: Asked, on?: { asked: Asked; picks: string }) => setAsks((list) => withAsk(settle(list, latestReply), a, on)), []);
  useEffect(() => petHears((a) => setAsks((list) => heard(settle(list, latestReply), a))), []);
  return {
    asks: now,
    ask,
    drop: useCallback((at: number) => setAsks((list) => list.filter((a) => a.at !== at)), []),
    seeAll: useCallback(() => setAsks((list) => (list.some((a) => a.answer && !a.seen) ? list.map((a) => (a.answer ? { ...a, seen: true } : a)) : list)), []),
  };
}
