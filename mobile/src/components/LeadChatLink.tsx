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
import { C } from "@/theme";

export function LeadChatLink({ hostId, lead, machine }: { hostId: string; lead: LeadEntry; machine?: string }) {
  const rows = useLeadRows(hostId, [lead]);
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
      {machine ? <Text style={styles.machine}>on {machine}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  machine: { color: C.faint, fontSize: 12, paddingHorizontal: 32, marginTop: -4, marginBottom: 4 },
});
