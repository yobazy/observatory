// A previewed page, PDF or video in react-native-webview (S81), as the
// desktop's preview frame: the page runs on its own, away from the app,
// and talks only through postMessage. In comment mode the machine adds
// pick.js (`?pick=1`), whose picks come here through a small bridge, and the
// pins go back the same way. Web links open in Safari, never in here.
import { useCallback, useEffect, useRef, type ComponentType, type Ref } from "react";
import { Linking, StyleSheet, View, type ViewStyle } from "react-native";
import { WebView } from "react-native-webview";
import { C } from "@/theme";

export interface Pin {
  n: number;
  selector: string;
  sent: boolean;
}

export interface PageProps {
  uri: string;
  headers: Record<string, string>;
  /** Where the machine serves previews: anything else opens in Safari. */
  base: string;
  pins: Pin[];
  /** What pick.js reported, unchecked: the caller checks it (pageTarget). */
  onPick?(raw: unknown): void;
  /** A PDF or a video: the viewer's own, no page of the agent's. */
  media?: boolean;
}

interface WebHandle {
  injectJavaScript(js: string): void;
}
/** react-native-webview 14's props come out as `never` under React 19.3's
 *  types (as TerminalView.tsx says), so the ones used are spelled out. */
const Web = WebView as unknown as ComponentType<{
  ref?: Ref<WebHandle>;
  source: { uri: string; headers?: Record<string, string> };
  originWhitelist: string[];
  style: ViewStyle;
  injectedJavaScriptBeforeContentLoaded: string;
  onMessage(e: { nativeEvent: { data: string } }): void;
  onShouldStartLoadWithRequest(r: { url: string }): boolean;
  javaScriptCanOpenWindowsAutomatically: boolean;
  onOpenWindow(e: { nativeEvent: { targetUrl: string } }): void;
  allowsInlineMediaPlayback: boolean;
  allowsBackForwardNavigationGestures: boolean;
  setSupportMultipleWindows: boolean;
}>;

/** pick.js posts to `window.parent`, which is the page itself here: pass
 *  what it says on to the app. */
const BRIDGE = `(function(){window.addEventListener("message",function(e){var d=e.data;if(!d||d.observatory!==true||d.type==="pins"||d.type==="mode")return;try{window.ReactNativeWebView.postMessage(JSON.stringify(d))}catch(_){}});})();true;`;

export function PageView({ uri, headers, base, pins, onPick }: PageProps) {
  const web = useRef<WebHandle>(null);
  const sendPins = useCallback(
    () => web.current?.injectJavaScript(`window.postMessage(${JSON.stringify({ observatory: true, type: "pins", pins })}, "*");true;`),
    [pins],
  );
  useEffect(sendPins, [sendPins]);
  return (
    <View style={styles.wrap}>
      <Web
        ref={web}
        source={{ uri, headers }}
        originWhitelist={["*"]}
        style={styles.web}
        injectedJavaScriptBeforeContentLoaded={BRIDGE}
        onMessage={(e) => {
          let d: { type?: string } | null = null;
          try {
            d = JSON.parse(e.nativeEvent.data);
          } catch {
            return;
          }
          if (d?.type === "ready") sendPins();
          else if (d?.type === "pick") onPick?.(d);
        }}
        onShouldStartLoadWithRequest={(r) => {
          if (r.url.startsWith(`${base}/preview/`) || r.url === "about:blank") return true;
          if (/^(https?|mailto):/i.test(r.url)) void Linking.openURL(r.url).catch(() => {});
          return false;
        }}
        javaScriptCanOpenWindowsAutomatically
        setSupportMultipleWindows={false}
        onOpenWindow={(e) => void Linking.openURL(e.nativeEvent.targetUrl).catch(() => {})}
        allowsInlineMediaPlayback
        allowsBackForwardNavigationGestures={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: C.term },
  web: { flex: 1, backgroundColor: "#fff" },
});
