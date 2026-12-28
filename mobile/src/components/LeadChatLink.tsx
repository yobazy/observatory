// A machine's lead as a chat row (S77, S75): LeadChatRow with that
// machine's latest reply and call, opening the chat on that machine, and
// the machine's name under it when there's more than one to tell apart.
import { StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { LeadEntry } from "@shared/nebula/leadChat";
import { useLeadRows } from "@/nebula/useLeads";
import { threadHref } from "@/nebula/routes";
import { haptic } from "@/lib/haptics";
import { LeadChatRow } from "./LeadChatRow";
import { useSendMark } from "@/nebula/outbox";
import { C, T } from "@/theme";

export function LeadChatLink({ hostId, lead, machine }: { hostId: string; lead: LeadEntry; machine?: string }) {
  const rows = useLeadRows(hostId, [lead]);
  const sending = useSendMark(hostId, lead.agentId); // S84
  return (
    <View>
      <LeadChatRow
        lead={lead}
        row={rows[lead.agentId]}
        onPress={() => {
          haptic.tap();
          router.push(threadHref(hostId, lead.agentId));
        }}
      />
      {machine || sending ? (
        <Text style={styles.machine}>
          {machine ? `on ${machine}` : ""}
          {machine && sending ? " · " : ""}
          {sending ? <Text style={{ color: sending === "failed" ? C.error : C.accent }}>{sending === "failed" ? "Not sent" : sending === "held" ? "↑ Queued" : "↑ Sending"}</Text> : null}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  machine: { color: C.faint, fontSize: T.caption, paddingHorizontal: 32, marginTop: 4 },
});
