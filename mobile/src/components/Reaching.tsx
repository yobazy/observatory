// A screen with nothing to show until a machine answers: rows on their way,
// and once it's clear none will come, why and what to do about it.
import { View } from "react-native";
import { refreshHost, retryNow } from "@/nebula/client";
import { namesOf, useAway } from "@/nebula/useAway";
import { Empty, Unpaired } from "./Empty";
import { Skeleton } from "./Motion";

export function Reaching({ hosts, rows, kind, label }: { hosts?: string[]; rows?: number; kind?: "rows" | "bubbles"; label: string }) {
  const { shown, away, noDaemon, revoked } = useAway(hosts);
  if (!shown.length || away.length + noDaemon.length + revoked.length < shown.length) return <Skeleton rows={rows} kind={kind} label={label} />;
  if (revoked.length === shown.length) return <Unpaired />;
  const names = namesOf((away.length ? away : noDaemon).map((h) => h.name));
  return (
    <View style={{ flexGrow: 1, paddingTop: 24 }}>
      <Empty
        glyph="machine"
        title={`Can't reach ${names}`}
        body={away.length ? `Check ${away.length > 1 ? "they're" : "it's"} awake, and that Tailscale is on. This keeps trying.` : "Nebula isn't answering there. This keeps trying."}
        action="Try again"
        onAction={() => {
          for (const h of away) retryNow(h.id);
          for (const h of noDaemon) void refreshHost(h.id).catch(() => {});
        }}
      />
    </View>
  );
}
