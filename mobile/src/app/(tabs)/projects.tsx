// Projects (S69, S75): every project across the paired machines with its
// threads from each (components/ProjectList.tsx), under the usage line
// and the leads of every project (components/HomeTop.tsx). The last tab.
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProjectList } from "@/components/ProjectList";
import { OfflineBar } from "@/components/OfflineBar";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";
import { useApp } from "@/nebula/store";
import { ProjectsTop } from "@/components/HomeTop";

export default function Projects() {
  const insets = useSafeAreaInsets();
  const anyLoaded = useApp((s) => s.hosts.some((h) => s.live[h.id]?.world.loaded));
  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <OfflineBar said={!anyLoaded} />
      <ProjectList title="Projects" bottom={TAB_BAR_HEIGHT + 90} head={<ProjectsTop />} />
    </View>
  );
}
