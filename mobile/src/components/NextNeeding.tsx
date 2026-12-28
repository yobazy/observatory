// Next needing you (S107), as Claude Duet's Next in Needs You: in a
// thread's header, "2 ›" while other threads wait on you, on any machine.
// A tap opens the next of them in place of this one, with a light tap felt,
// and passes this one for the run, so the count goes down as you go
// (nebula/goToView.ts). A thread opened any other way starts a new run.
// S148: failing n8n pipelines need you too: they're counted, and once no
// thread is left to go to, a tap opens Tasks, where they're listed.
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { router } from "expo-router";
import { useTasks } from "@/nebula/useTasks";
import { usePipelineRows } from "@/nebula/pipelines";
import { hopFrom, hopped, newRun, nextNeeding } from "@/nebula/goToView";
import { threadHref } from "@/nebula/routes";
import { track } from "@/metrics/track";
import { haptic } from "@/lib/haptics";
import { C, R, T } from "@/theme";
import { Glyph } from "@/components/icons";

/** Opened by Next: the run goes on. */
export const VIA_NEXT = "next";

/** A thread screen starts a new run unless Next opened it. */
export function useHopRun(via: string | undefined) {
  useEffect(() => {
    if (via !== VIA_NEXT) newRun();
  }, [via]);
}

export function NextNeeding({ current }: { current: string }) {
  const [now] = useState(() => Date.now());
  const tasks = useTasks(now);
  const { count: threads, next } = nextNeeding(tasks.all, current, hopped());
  const pipes = usePipelineRows().length;
  const count = threads + pipes;
  if (!next && !pipes) return null;
  return (
    <Pressable
      onPress={() => {
        haptic.press();
        if (!next) {
          track("action", "goto.next", { c: count, kind: "pipelines" });
          router.navigate("/tasks");
          return;
        }
        hopFrom(current);
        track("action", "goto.next", { c: count - 1 }, next.hostId);
        const to = threadHref(next.hostId, next.agent.id);
        router.replace({ pathname: to.pathname, params: { ...to.params, via: VIA_NEXT } });
      }}
      hitSlop={8}
      style={({ pressed }) => [styles.btn, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityLabel={
        next
          ? `Next needing you: ${next.agent.name}${next.hostName && next.hostId !== current.split("/")[0] ? ` on ${next.hostName}` : ""}. ${count} waiting`
          : `${pipes} ${pipes === 1 ? "pipeline" : "pipelines"} failing: open Tasks`
      }
    >
      <Text style={styles.text}>{count}</Text>
      <Glyph id="right" color={C.accentInk} size={10} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { flexDirection: "row", gap: 5, minWidth: 44, height: 30, paddingHorizontal: 11, borderRadius: R.pill, backgroundColor: C.waiting, alignItems: "center", justifyContent: "center" },
  text: { color: C.accentInk, fontSize: T.small, fontWeight: "700", fontVariant: ["tabular-nums"] },
});
