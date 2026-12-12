// Projects (S69, S75): every project across the paired machines with its
// threads from each (components/ProjectList.tsx).
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProjectList } from "@/components/ProjectList";
import { OfflineBar } from "@/components/OfflineBar";

export default function Projects() {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1 }}>
      <OfflineBar />
      <ProjectList bottom={insets.bottom + 24} />
    </View>
  );
}
