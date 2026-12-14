// Projects (S69, S75): every project across the paired machines with its
// threads from each (components/ProjectList.tsx), and since S97 what Home's
// head held (components/HomeTop.tsx). The fourth tab.
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProjectList } from "@/components/ProjectList";
import { OfflineBar } from "@/components/OfflineBar";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";
import { HomeTop } from "@/components/HomeTop";

export default function Projects() {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <OfflineBar />
      <ProjectList title="Projects" bottom={TAB_BAR_HEIGHT + 90} head={<HomeTop />} />
    </View>
  );
}
