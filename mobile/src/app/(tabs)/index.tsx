// Chat (S97), the first tab, as Claude Duet opens: one assistant to text,
// on the machine set as its home (pc by default), kept by that machine's
// serve. Its conversation is the lead chat (S77) with reply cards and chips
// (S80); the tasks its replies name sit under them, and a compact row says
// when one finishes or needs you, opening it. Until it's there: why
// (starting, off, an older serve). What Home showed is at the top of
// Projects now. While it's open, the phone tells the assistant's machine
// what the other machines have, for its context file. The morning brief
// (S98) is a card above the conversation on the day it's sent. S107: the
// search button in its header is Go to (components/GoTo.tsx).
import { useFoldTasks } from "@/nebula/items";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tasksAcross } from "@shared/nebula/taskStates";
import { useApp, useSockets } from "@/nebula/store";
import { useDecisions } from "@/nebula/decisions";
import { useMachines } from "@/nebula/fleet";
import { leadKeys, useLeadsAcross } from "@/nebula/useLeads";
import { assistantLead, setAssistantHome, useAssistant, useHomeKnown, useNoteMachines } from "@/nebula/assistant";
import { toast } from "@/nebula/toast";
import { Reaching } from "@/components/Reaching";
import { LeadChat } from "@/components/LeadChat";
import { BriefCard } from "@/components/BriefCard";
import { useBrief } from "@/nebula/brief";
import { OfflineBar } from "@/components/OfflineBar";
import { TabHeader } from "@/components/TabHeader";
import { GoToButton } from "@/components/GoTo";
import { Empty, Unpaired } from "@/components/Empty";

/** How often the other machines' summary is worked out again. */
const SUMMARY_MS = 60_000;

/** Tells the assistant's machine what the others have, for its context.
 *  Draws nothing, and is on its own because every machine's every event is
 *  its business and not the chat's. */
function Notes({ homeId, focused }: { homeId: string | null; focused: boolean }) {
  const machines = useMachines();
  const leads = useLeadsAcross();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!focused) return;
    const t = setInterval(() => setNow(Date.now()), SUMMARY_MS);
    return () => clearInterval(t);
  }, [focused]);
  const { list, ready } = useDecisions();
  const each = useMemo(() => tasksAcross({ machines: machines.filter((m) => m.world.loaded), decisions: list.map((d) => d.key), hide: leadKeys(leads), now }), [machines, list, leads, now]);
  const tasks = useFoldTasks(each, machines);
  useNoteMachines(homeId, tasks, ready ? list : null, now);
  return null;
}

export default function Chat() {
  const hosts = useApp((s) => s.hosts);
  const sockets = useSockets();
  const booted = useApp((s) => s.booted);
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const { at, home, statuses } = useAssistant();

  useHomeKnown(home, statuses);
  // S98: the morning brief, at the top while it's today's.
  const brief = useBrief(at ? (home?.hostId ?? at.hostId) : null, focused);

  if (booted && !hosts.length)
    return (
      <View style={{ flex: 1, paddingTop: insets.top }}>
        <Empty glyph="machine" title="Pair a machine" body="Run `observatory pair` where your agents run." action="Pair" onAction={() => router.push("/pair")} />
      </View>
    );
  if (hosts.length && hosts.every((h) => sockets[h.id] === "revoked"))
    return (
      <View style={{ flex: 1, paddingTop: insets.top }}>
        <Unpaired />
      </View>
    );
  const notes = <Notes homeId={home?.hostId ?? at?.hostId ?? null} focused={focused} />;
  if (at)
    return (
      <>
      {notes}
      <LeadChat
        key={`${at.hostId}/${at.agent.id}`}
        hostId={at.hostId}
        lead={assistantLead(at.agent)}
        agent={at.agent}
        assistant
        bare="tab"
        tools={<GoToButton from="chat" />}
        above={brief.brief ? <BriefCard brief={brief.brief} homeId={home?.hostId ?? at.hostId} onPutAway={brief.putAway} /> : null}
      />
      </>
    );

  const known = hosts.filter((h) => statuses[h.id] !== undefined);
  const newer = hosts.filter((h) => statuses[h.id]);
  const turnOn = async (hostId: string, name: string) => {
    const { ok, say } = await setAssistantHome(hostId);
    toast(ok && say.startsWith("The assistant lives") ? `Starting the assistant on ${name}` : say);
  };
  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      {notes}
      <OfflineBar />
      <View style={styles.head}>
        <TabHeader title="Chat" right={<GoToButton from="chat" />} />
      </View>
      {!known.length ? (
        <Reaching rows={3} label="Connecting" />
      ) : home ? (
        <Empty glyph="bubble" title={`Starting on ${home.name}`} body={home.status.why && home.status.why !== "Starting." ? home.status.why : "It opens here in a moment."} />
      ) : newer.length ? (
        <Empty
          glyph="bubble"
          title="The assistant is off"
          body="Text it like a person; it starts tasks for longer work."
          action={`Turn it on at ${newer[0].name}`}
          onAction={() => void turnOn(newer[0].id, newer[0].name)}
        />
      ) : (
        <Empty glyph="update" title="Update Observatory first" body="The assistant needs the latest `observatory serve`." />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: 16 },
});
