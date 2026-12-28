// Every chat (S200; a screen of its own since S205), by the day you last
// spoke in it. Home's Recent has the latest of them among the tasks.
import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { chatsAcross } from "@/nebula/chatPlace";
import { setChatting } from "@/nebula/homeDesk";
import { useMachines } from "@/nebula/fleet";
import { useApp } from "@/nebula/store";
import { Chats } from "@/components/Chats";
import { Empty } from "@/components/Empty";
import { OfflineBar } from "@/components/OfflineBar";
import { Reaching } from "@/components/Reaching";

export default function ChatsScreen() {
  const machines = useMachines();
  const loaded = useApp((a) => a.hosts.some((h) => a.live[h.id]?.world.loaded));
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1 }}>
      <OfflineBar said={!loaded} />
      {loaded && !chatsAcross(machines).length ? (
        <Empty glyph="bubble" title="No chats yet" body="Think out loud on Home: an idea, a question, a brain dump. Each chat is kept here." action="Start one" onAction={() => (setChatting(true), router.navigate("/"))} />
      ) : loaded ? (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }}>
          <Chats machines={machines} />
        </ScrollView>
      ) : (
        <Reaching rows={4} label="Connecting" />
      )}
    </View>
  );
}
