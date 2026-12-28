// A previewed page, PDF or video in react-native-webview (S81), as the
// desktop's preview frame: the page runs on its own, away from the app,
// and talks only through postMessage. In comment mode the machine adds
// pick.js (`?pick=1`), whose picks come here through a small bridge, and the
// pins go back the same way. Web links open in Safari, never in here.
import { useCallback, useEffect, useRef, useState, type ComponentType, type Ref } from "react";
import { Linking, StyleSheet, View, type ViewStyle } from "react-native";
import { WebView } from "react-native-webview";
import { Skeleton } from "./Motion";
import { ReadNotice } from "./ReadNotice";
import { C } from "@/theme";

export interface Pin {
  n: number;
  selector: string;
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
  reload(): void;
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
  onLoadEnd(): void;
  onError(e: { nativeEvent: { description?: string } }): void;
  onHttpError(e: { nativeEvent: { statusCode: number; url?: string } }): void;
  onContentProcessDidTerminate(): void;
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

export function PageView({ uri, headers, base, pins, onPick, media }: PageProps) {
  const web = useRef<WebHandle>(null);
  const sendPins = useCallback(
    () => web.current?.injectJavaScript(`window.postMessage(${JSON.stringify({ observatory: true, type: "pins", pins })}, "*");true;`),
    [pins],
  );
  useEffect(sendPins, [sendPins]);
  // iOS hands a video to its player and never says its load ended, so only a
  // page is covered while it opens.
  const first = media ? "shown" : "loading";
  const [state, setState] = useState<"loading" | "shown" | { why: string }>(first);
  const again = () => {
    setState(first);
    web.current?.reload();
  };
  return (
    <View style={styles.wrap}>
      <Web
        ref={web}
        source={{ uri, headers }}
        originWhitelist={["*"]}
        style={styles.web}
        injectedJavaScriptBeforeContentLoaded={BRIDGE}
        onLoadEnd={() => setState((s) => (s === "loading" ? "shown" : s))}
        onError={(e) => setState({ why: e.nativeEvent.description || "The machine didn't answer." })}
        // The page itself, not a part of it that's missing.
        onHttpError={(e) => (!e.nativeEvent.url || e.nativeEvent.url.split("#")[0] === uri.split("#")[0]) && setState({ why: `The machine answered ${e.nativeEvent.statusCode}.` })}
        onContentProcessDidTerminate={again}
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
      {state === "shown" ? null : (
        <View style={styles.over}>{state === "loading" ? <Skeleton rows={6} label="Opening it" /> : <ReadNotice subject="this" error={state.why} hint={null} onAgain={again} />}</View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  over: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: C.term, padding: 16 },
  wrap: { flex: 1, backgroundColor: C.term },
  web: { flex: 1, backgroundColor: "#fff" },
});
