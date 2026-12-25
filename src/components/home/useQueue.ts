// The questions Home has to decide, and the ones put off, as they stand now.
import { useEffect, useMemo, useState } from "react";
import { recheck, useReadOnce, useWaiting, type Waiting } from "../../nebula/decisions";
import { threadListedUnder, useAppState } from "../../nebula/store";
import { counts } from "../../nebula/home/counts";
import { getDesk, putOffs, setDesk, useDesk } from "../../nebula/home/desk";
import { stillOff, untilMs } from "../../nebula/home/later";
import { contentOf, hubOrder, questionKey, type Row } from "../../nebula/home/queue";
import { isAnswered, outgoing } from "../../nebula/home/send";

export interface Queue {
  /** Nothing's known yet: the threads are still being read. */
  reading: boolean;
  due: Row[];
  later: Row[];
  now: number;
}

/** A long first read isn't waited out once it has found something. */
const READ_MS = 2_500;
/** How often the clock is looked at: a question comes back within this. */
const TICK_MS = 15_000;

export function useQueue(): Queue {
  const state = useAppState();
  const waiting = useWaiting();
  const read = useReadOnce();
  const off = putOffs.use();
  outgoing.use();
  const { current } = useDesk();
  const [now, setNow] = useState(Date.now);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), READ_MS);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    recheck();
    let n = 0;
    const t = setInterval(() => {
      setNow(Date.now());
      if (++n % 4 === 0) recheck();
    }, TICK_MS);
    return () => clearInterval(t);
  }, []);
  const rows = useMemo(
    () => (waiting ?? []).filter((w) => !isAnswered(w)).map((w): Row => ({ w, project: threadListedUnder(state, w.agent) ?? "" })),
    [waiting, state.worktrees, state.projects, state.machineOf],
  );
  // One that's back, or asks something else now, is done being put off.
  useEffect(() => {
    if (!read) return;
    for (const { w } of rows) {
      const p = off[w.agent.id];
      if (!p || stillOff(p, w, Math.max(now, Date.now()))) continue;
      cameBack(w, untilMs(p.until) <= Date.now() ? "due" : "changed");
    }
  }, [rows, off, now, read]);
  const isOff = (r: Row) => stillOff(off[r.w.agent.id], r.w, now);
  return {
    reading: !read && !(waited && rows.length > 0),
    due: hubOrder(rows.filter((r) => !isOff(r)), current?.project ?? null),
    later: rows.filter(isOff).sort((a, b) => untilMs(off[a.w.agent.id].until) - untilMs(off[b.w.agent.id].until)),
    now,
  };
}

/** Its Later is over: its time came, you asked for it, or it changed. */
export function cameBack(w: Waiting, how: "due" | "early" | "changed") {
  const p = putOffs.get()[w.agent.id];
  if (!p) return;
  counts.count(questionKey(w), "home.return", { kind: how }, p.until);
  putOffs.set((s) => Object.fromEntries(Object.entries(s).filter(([id]) => id !== w.agent.id)));
  const { run } = getDesk();
  const i = run.saved.indexOf(p.until);
  if (how === "early" && i >= 0) setDesk({ run: { ...run, saved: run.saved.filter((_, j) => j !== i) } });
}

export function putOff(w: Waiting, until: string) {
  putOffs.set((s) => ({ ...s, [w.agent.id]: { until, of: contentOf(w), at: Date.now() } }));
  counts.count(questionKey(w), "home.later", {}, until);
  const { run } = getDesk();
  setDesk({ run: { ...run, saved: [...run.saved, until] } });
}
