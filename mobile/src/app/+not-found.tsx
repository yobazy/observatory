// A link to somewhere the app hasn't got (an old one, or a typo).
import { router, Stack } from "expo-router";
import { Empty } from "@/components/Empty";

export default function NotFound() {
  return (
    <>
      <Stack.Screen options={{ title: "" }} />
      <Empty glyph="search" title="Nothing here" body="That link doesn't lead anywhere in the app." action="Go to Home" onAction={() => router.replace("/")} />
    </>
  );
}
