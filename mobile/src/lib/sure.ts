// Asked first, in iOS's own alert, before what would lose something: one
// way of asking for all of them. The web preview has the browser ask.
import { Alert, Platform } from "react-native";

export function sure(title: string, body: string, yes: string, go: () => void) {
  if (Platform.OS === "web") return void ((globalThis as { confirm?(m: string): boolean }).confirm?.(`${title}\n\n${body}`) !== false && go());
  Alert.alert(title, body, [
    { text: "Cancel", style: "cancel" },
    { text: yes, style: "destructive", onPress: go },
  ]);
}
