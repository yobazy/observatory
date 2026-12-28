// Next needing you (S107), as Claude Duet's Next in Needs You: in a
// thread's header, "2 ›" while other threads wait on you, on any machine.
// A tap opens the next of them in place of this one, with a light tap felt,
// and passes this one for the run, so the count goes down as you go
// (nebula/goToView.ts). A thread opened any other way starts a new run.
// S148: failing n8n pipelines need you too: they're counted, and once no
// thread is left to go to, a tap opens Tasks, where they're listed.
import { useEffect, useState } from "react";
import { router } from "expo-router";
import { useTasks } from "@/nebula/useTasks";
import { usePipelineRows } from "@/nebula/pipelines";
import { hopFrom, hopped, newRun, nextNeeding } from "@/nebula/goToView";
import { threadHref } from "@/nebula/routes";
import { track } from "@/metrics/track";
import type { Tool } from "./tools";

/** Opened by Next: the run goes on. */
export const VIA_NEXT = "next";

/** A thread screen starts a new run unless Next opened it. */
export function useHopRun(via: string | undefined) {
  useEffect(() => {
    if (via !== VIA_NEXT) newRun();
  }, [via]);
}

export function useNextNeeding(current: string): Tool | null {
  const [now] = useState(() => Date.now());
  const tasks = useTasks(now);
  const { count: threads, next } = nextNeeding(tasks.all, current, hopped());
  const pipes = usePipelineRows().length;
  const count = threads + pipes;
  if (!next && !pipes) return null;
  const go = () => {
    if (!next) {
      track("action", "goto.next", { c: count, kind: "pipelines" });
      router.navigate("/tasks");
      return;
    }
    hopFrom(current);
    track("action", "goto.next", { c: count - 1 }, next.hostId);
    const to = threadHref(next.hostId, next.agent.id);
    router.replace({ pathname: to.pathname, params: { ...to.params, via: VIA_NEXT } });
  };
  return {
    id: "next",
    symbol: "chevron.right",
    glyph: "right",
    words: `Next · ${count}`,
    label: next
      ? `Next needing you: ${next.agent.name}${next.hostName && next.hostId !== current.split("/")[0] ? ` on ${next.hostName}` : ""}. ${count} waiting`
      : `${pipes} ${pipes === 1 ? "pipeline" : "pipelines"} failing: open Tasks`,
    onPress: go,
  };
}
