// Settings › Projects (S95): every project across the machines, each opening
// its settings page (project-settings.tsx), as the Projects tab's ⋯ › Settings
// does.
import { UNDER_BAR } from "@/components/TabPage";
import { ScrollView, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isAssistant } from "@shared/nebula/assistant";
import { useProjectGroups } from "@/nebula/fleet";
import { projectSettingsHref } from "@/nebula/routes";
import { ProjectMark } from "@/components/ProjectMark";
import { PageNote, RowGroup, RowLine, rowStyles } from "@/components/SettingRows";
import { Empty } from "@/components/Empty";
import { haptic } from "@/lib/haptics";
import { C, LH, T, TAP } from "@/theme";
import { Glyph } from "@/components/icons";

export default function ProjectsSettings() {
  // The assistant's own project isn't one of yours.
  const groups = useProjectGroups().filter((g) => !g.locations.some((l) => isAssistant({ repo_path: l.path })));
  const insets = useSafeAreaInsets();
  if (!groups.length) return <Empty glyph="stack" title="No projects yet" body="Your machines' projects show here." />;
  return (
    <ScrollView {...UNDER_BAR} contentContainerStyle={[rowStyles.page, { paddingBottom: insets.bottom + 40 }]}>
      <PageNote title="How each project's tasks run" text="How each project's tasks run. What a project doesn't set follows Settings › Thread defaults." />
      <RowGroup>
        {groups.map((g, i) => (
          <View key={g.key}>
            {i > 0 && <RowLine />}
            <Pressable
              onPress={() => {
                haptic.tap();
                router.push(projectSettingsHref(g));
              }}
              accessibilityRole="button"
              accessibilityLabel={`${g.name}, on ${g.locations.map((l) => l.hostName).join(" and ")}`}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
            >
              <ProjectMark name={g.name} places={g.locations.map((l) => ({ hostId: l.hostId, path: l.path }))} size={24} />
              <View style={styles.text}>
                <Text style={styles.name}>{g.name}</Text>
                <Text style={styles.where}>{[...new Set(g.locations.map((l) => l.hostName))].join(" · ")}</Text>
              </View>
              <Glyph id="right" color={C.faint} size={13} />
            </Pressable>
          </View>
        ))}
      </RowGroup>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: TAP + 12, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  text: { flex: 1 },
  name: { color: C.text, fontSize: T.title, lineHeight: LH.title, fontWeight: "600" },
  where: { color: C.faint, fontSize: T.note, lineHeight: LH.note },
});
