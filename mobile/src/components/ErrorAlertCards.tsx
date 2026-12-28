// An app's errors jumped (S180): one card an alert at the top of Tasks, where
// its notification opens. Start a fix opens New task filled in, when the
// machine has Observatory's own project; once a thread is on it, the card says
// so, with that thread and how it's doing, and goes when it's finished. × puts
// it away on every device. Read
// from the machine the metrics go to when Tasks comes to the front.
import { useEffect, useMemo, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { alertLine, alertTitle, fixOf, fixStand, fixTask, readAlerts, startsFix, type ErrorAlert } from "@shared/nebula/errorAlerts";
import { isObservatory } from "@shared/nebula/lead";
import { isOnline } from "@shared/hub/fleet";
import { conn } from "@/nebula/conns";
import { useMachines } from "@/nebula/fleet";
import { useMergeOf } from "@/nebula/items";
import { useThreadWord } from "@/nebula/threadState";
import { threadHref } from "@/nebula/routes";
import { useApp } from "@/nebula/store";
import { toast } from "@/nebula/toast";
import { metricsHost } from "@/metrics/phone";
import { haptic } from "@/lib/haptics";
import { C, LH, R, SLOP, T, TAP } from "@/theme";

export function ErrorAlertCards({ on }: { on: boolean }) {
  const [alerts, setAlerts] = useState<ErrorAlert[]>([]);
  const hostId = metricsHost();
  const reached = useApp((s) => !!hostId && isOnline(s.live[hostId]));
  const project = useApp((s) => (hostId ? Object.values(s.live[hostId]?.world.projects ?? {}).find(isObservatory)?.id : undefined));
  useEffect(() => {
    if (!hostId || !on || !reached) return;
    let live = true;
    const read = () => {
      void conn(hostId)
        .invoke<unknown>("metrics_alerts")
        // An older server doesn't know them.
        .then((v) => live && setAlerts(readAlerts(v)))
        .catch(() => {});
    };
    read();
    const sub = AppState.addEventListener("change", (s) => s === "active" && read());
    return () => {
      live = false;
      sub.remove();
    };
  }, [hostId, on, reached]);
  if (!hostId || !alerts.length) return null;

  const away = (a: ErrorAlert) => {
    haptic.tap();
    setAlerts((all) => all.filter((x) => x.id !== a.id));
    conn(hostId)
      .invoke("metrics_alert_away", { id: a.id })
      .catch(() => {
        setAlerts((all) => [a, ...all]);
        toast("Couldn't put it away. Try again.");
      });
  };
  return (
    <>
      {alerts.map((a) => (
        <Card
          key={a.id}
          alert={a}
          onAway={() => away(a)}
          onStart={
            project
              ? () => {
                  haptic.tap();
                  router.push({ pathname: "/new", params: { task: fixTask(a), host: hostId, project } });
                }
              : undefined
          }
        />
      ))}
    </>
  );
}

/** One alert, with Start a fix or the thread on it, on whichever machine. */
function Card({ alert: a, onAway, onStart }: { alert: ErrorAlert; onAway: () => void; onStart?: () => void }) {
  const machines = useMachines();
  const found = useMemo(() => {
    const host = new Map(machines.flatMap((m) => Object.values(m.world.agents).map((t) => [t, m.hostId] as const)));
    const thread = fixOf(a, host.keys());
    return thread && { thread, hostId: host.get(thread)! };
  }, [a, machines]);
  const mergeOf = useMergeOf(machines);
  const stand = fixStand(a, found?.thread ?? null, found && mergeOf(found.hostId, found.thread));
  if (stand === "done") return null;
  const start = startsFix(stand);
  const link = (label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.fix, pressed && { backgroundColor: C.press }]}>
      <Text style={styles.fixText}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.card} accessibilityRole="alert">
      <View style={styles.head}>
        <Text style={styles.title}>{alertTitle(a, stand)}</Text>
        <Pressable hitSlop={SLOP} onPress={onAway} accessibilityRole="button" accessibilityLabel="Put this alert away" style={styles.close}>
          <Text style={styles.closeText}>×</Text>
        </Pressable>
      </View>
      <Text style={styles.line}>{alertLine(a)}</Text>
      {found && (
        <Text style={styles.line} numberOfLines={2}>
          <Text style={{ color: C.text }}>{found.thread.name}</Text> · {found.thread.archived ? "Done" : <ThreadWord hostId={found.hostId} thread={found.thread} />}
        </Text>
      )}
      <View style={styles.acts}>
        {found &&
          link("Open fix", () => {
            haptic.tap();
            router.push(threadHref(found.hostId, found.thread.id));
          })}
        {onStart && start ? link(start, onStart) : null}
      </View>
    </View>
  );
}

function ThreadWord({ hostId, thread }: { hostId: string; thread: Parameters<typeof useThreadWord>[1] }) {
  return <>{useThreadWord(hostId, thread)}</>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: R.card, padding: 14, gap: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  head: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  title: { flex: 1, color: C.text, fontSize: T.body, lineHeight: LH.body, fontWeight: "700" },
  close: { minWidth: TAP, minHeight: TAP, alignItems: "flex-end", justifyContent: "center", marginVertical: -10 },
  closeText: { color: C.faint, fontSize: 22 },
  line: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  acts: { flexDirection: "row", gap: 20 },
  fix: { minHeight: TAP, justifyContent: "center", borderRadius: R.row },
  fixText: { color: C.accent, fontSize: T.body, lineHeight: LH.body, fontWeight: "600" },
});
