// Projects (S69, S75): every project across the paired machines with its
// threads from each (components/ProjectList.tsx). The second tab.
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProjectList } from "@/components/ProjectList";
import { OfflineBar } from "@/components/OfflineBar";
import { TabHeader } from "@/components/TabHeader";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";

export default function Projects() {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <OfflineBar />
      <ProjectList header={<TabHeader title="Projects" />} bottom={TAB_BAR_HEIGHT + 90} />
    </View>
  );
}
