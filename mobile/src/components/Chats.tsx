// Your chats that belong to no project (`@shared/nebula/chats`), on
// their own page: each by its name and the last thing you
// said in it, under the day you said it.
import { memo, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { relativeTime } from "@shared/nebula/age";
import { byDay, chattedAt, lastSaid } from "@shared/nebula/chats";
import { chatsAcross, type PhoneChat } from "@/nebula/chatPlace";
import type { HostMachine } from "@/nebula/fleet";
import { useThreadWord } from "@/nebula/threadState";
import { threadHref } from "@/nebula/routes";
import { rowActions, rowSwipes } from "@/nebula/rowSwipes";
import { layoutNext } from "@/lib/motion";
import { NATIVE_HOLD } from "@/lib/hold";
import { haptic } from "@/lib/haptics";
import { useMinute } from "@/lib/useMinute";
import { C, LH, SECTION, SLOP, T } from "@/theme";
import { RowCard } from "./RowCard";
import { SwipeRow } from "./SwipeRow";
import { ThreadHold } from "./ThreadHold";
import { MarkOf } from "./ThreadMark";

/** Listed before "Show all". */
const SHOWN = 20;

export const Chats = memo(function Chats({ machines }: { machines: readonly HostMachine[] }) {
  const now = useMinute(useIsFocused());
  const all = useMemo(() => chatsAcross(machines), [machines]);
  const [whole, setWhole] = useState(false);
  const shown = whole ? all : all.slice(0, SHOWN);
  // The machine is only worth saying when they're on more than one.
  const mixed = new Set(all.map((c) => c.hostId)).size > 1;
  const of = new Map(shown.map((c) => [c.agent, c]));
  if (!all.length) return null;
  return (
    <View style={styles.wrap}>
      {byDay(shown.map((c) => c.agent), now).map(({ day, chats }) => (
        <View key={day}>
          <Text style={styles.head} accessibilityRole="header">
            {day}
          </Text>
          {chats.map((a, i) => (
            <ChatRow key={`${of.get(a)!.hostId}/${a.id}`} chat={of.get(a)!} now={now} machine={mixed} first={i === 0} last={i === chats.length - 1} />
          ))}
        </View>
      ))}
      {all.length > shown.length ? (
        <Pressable onPress={() => (haptic.tap(), setWhole(true))} hitSlop={SLOP} accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.5 }}>
          <Text style={styles.all}>Show all {all.length}</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

function ChatRow({ chat: { hostId, hostName, agent }, now, machine, first, last }: { chat: PhoneChat; now: number; machine: boolean; first: boolean; last: boolean }) {
  const said = lastSaid(agent);
  const word = useThreadWord(hostId, agent);
  const swipes = rowSwipes(hostId, agent, undefined, layoutNext);
  const age = relativeTime(chattedAt(agent), now);
  return (
    <RowCard first={first} last={last} inset={42}>
      <SwipeRow swipes={swipes}>
      <ThreadHold hostId={hostId} agent={agent}>
      {(more) => (
      <Pressable
        onLongPress={NATIVE_HOLD ? undefined : more}
        {...rowActions(swipes, more)}
        onPress={() => {
          haptic.tap();
          router.push(threadHref(hostId, agent.id));
        }}
        accessibilityRole="button"
        accessibilityLabel={`${agent.name}${machine ? ` on ${hostName}` : ""}, ${word}. ${said} ${age}`}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
      >
        <View style={styles.lead}>
          <MarkOf hostId={hostId} id={agent.id} size={14} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.top}>
            <Text style={[styles.name, agent.unseen && { fontWeight: "700" }]} numberOfLines={1}>
              {agent.name}
            </Text>
            <Text style={styles.age}>{machine ? `${hostName} · ${age}` : age}</Text>
          </View>
          {said ? (
            <Text style={styles.said} numberOfLines={1}>
              {said}
            </Text>
          ) : null}
        </View>
      </Pressable>
      )}
      </ThreadHold>
      </SwipeRow>
    </RowCard>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 20, marginTop: 8, marginHorizontal: -16 },
  head: { ...SECTION, paddingHorizontal: 20, paddingBottom: 8 },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 10, paddingRight: 14, paddingLeft: 10, minHeight: 60, gap: 4 },
  lead: { width: 28, alignItems: "center", alignSelf: "flex-start", paddingTop: 4 },
  top: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { flex: 1, color: C.text, fontSize: T.body, fontWeight: "500" },
  age: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"] },
  said: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  all: { color: C.link, fontSize: T.small, paddingHorizontal: 20 },
});
