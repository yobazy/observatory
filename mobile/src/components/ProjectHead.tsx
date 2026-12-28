// A project's header in the Projects list (S75): its mark, name and
// machines; a tap opens its chat, tasks and notes (S97), the chevron folds
// it, ⋯ has its actions. Drawn again only when what it says changes.
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { ProjectGroup } from "@/nebula/projectGroups";
import { channelHref } from "@/nebula/routes";
import { haptic } from "@/lib/haptics";
import { sameProps } from "@/lib/same";
import { C, LH, T, TAP } from "@/theme";
import { Chevron } from "./icons/Chevron";
import { HoldArea, HoldItems } from "./HoldMenu";
import type { SheetAction } from "./Sheet";
import { MoreButton } from "./MoreButton";
import { ProjectMark } from "./ProjectMark";

export const ProjectHead = memo(function ProjectHead({
  group,
  folded,
  total,
  waiting,
  fixed,
  note,
  onFold,
  onMenu,
  menu,
}: {
  group: ProjectGroup;
  folded: boolean;
  total: number;
  waiting: number;
  /** While searching every match is open: nothing to fold. */
  fixed: boolean;
  /** Just added, or opened from elsewhere: marked with why. */
  note: string | null;
  onFold(group: ProjectGroup, fold: boolean): void;
  onMenu(group: ProjectGroup): void;
  /** Its actions, for the menu it opens when held. */
  menu(group: ProjectGroup): SheetAction[][];
}) {
  const { name, locations } = group;
  return (
    <HoldArea back={C.night} items={() => <HoldItems groups={menu(group)} />}>
    <View style={styles.head}>
      <Pressable
        onPress={() => {
          haptic.tap();
          onFold(group, !folded);
        }}
        disabled={fixed}
        style={({ pressed }) => [styles.fold, pressed && { opacity: 0.5 }]}
        accessibilityRole="button"
        accessibilityState={{ expanded: !folded }}
        accessibilityLabel={`${folded ? "Expand" : "Collapse"} ${name}`}
      >
        <Chevron open={!folded} />
      </Pressable>
      <Pressable
        onPress={() => {
          haptic.tap();
          router.push(channelHref(group.key));
        }}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${total} ${total === 1 ? "thread" : "threads"}${waiting ? `, ${waiting} waiting` : ""}, on ${locations.map((l) => `${l.hostName}${l.online ? "" : ", not reached"}`).join(" and ")}. Open its chat, tasks and notes`}
        // A row held darkens, as the desktop's rows do.
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.6 }]}
      >
        <ProjectMark name={name} places={locations.map((l) => ({ hostId: l.hostId, path: l.path }))} size={30} />
        <View style={styles.words}>
          <View style={styles.titleRow}>
            <Text style={[styles.title, note !== null && { color: C.accent }]} numberOfLines={1}>
              {name}
            </Text>
            {note ? <Text style={styles.added}>{note}</Text> : null}
            {waiting ? <Text style={styles.badge}>{waiting}</Text> : null}
            {folded && total ? <Text style={styles.count}>{total}</Text> : null}
          </View>
          <Text style={styles.places} numberOfLines={1}>
            {locations.map((l, i) => (
              <Text key={`${l.hostId}-${l.projectId}`} style={!l.online && styles.off}>
                {i ? " · " : ""}
                {l.hostName}
              </Text>
            ))}
          </Text>
        </View>
      </Pressable>
      <MoreButton label={`${name}: actions`} onPress={() => onMenu(group)} />
    </View>
    </HoldArea>
  );
}, sameProps);

const pill = { fontSize: T.caption, fontWeight: "700", borderRadius: 9, overflow: "hidden", minWidth: 18, textAlign: "center", paddingHorizontal: 5, fontVariant: ["tabular-nums"] } as const;
const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", paddingLeft: 8, paddingRight: 16, paddingTop: 14, paddingBottom: 4 },
  fold: { width: TAP, marginLeft: -4, height: TAP, alignItems: "center", justifyContent: "center" },
  main: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP, marginLeft: -4 },
  words: { flex: 1, gap: 1 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { color: C.text, fontSize: T.title, lineHeight: LH.title, fontWeight: "700", flexShrink: 1 },
  places: { color: C.muted, fontSize: T.note, lineHeight: LH.note },
  off: { color: C.faint },
  badge: { ...pill, color: C.accentInk, backgroundColor: C.waiting },
  count: { ...pill, color: C.muted, backgroundColor: C.raised },
  added: { color: C.accentInk, backgroundColor: C.accent, fontSize: T.tiny, fontWeight: "700", borderRadius: 6, overflow: "hidden", paddingHorizontal: 6, paddingVertical: 1 },
});
