// A file to preview full screen, on its machine (S81): Previewer.tsx.
import { useLocalSearchParams } from "expo-router";
import { useHostId } from "@/nebula/routes";
import { Previewer } from "@/components/Previewer";

export default function PreviewScreen() {
  const hostId = useHostId();
  const { path = "", thread, rev } = useLocalSearchParams<{ path: string; thread?: string; rev?: string }>();
  return <Previewer key={`${hostId}\n${path}`} hostId={hostId} path={path} thread={thread} rev={rev} />;
}
