// The terminal in a WebView on the phone, as Orca's mobile app has it.
import { forwardRef, useImperativeHandle, useMemo, useRef, type ComponentType, type Ref } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { WebView } from "react-native-webview";
import { parseFromPage, terminalHtml, type FromPage, type ToPage } from "./page";
import { C } from "@/theme";

/** react-native-webview 14's props come out as `never` under React 19.3's
 *  types (its iOS, Android and Windows props intersect badly), so the props
 *  this uses are spelled out here. */
interface WebHandle {
  postMessage(m: string): void;
  reload(): void;
}
const Web = WebView as unknown as ComponentType<{
  ref?: Ref<WebHandle>;
  source: { html: string };
  originWhitelist: string[];
  style: ViewStyle;
  scrollEnabled: boolean;
  bounces: boolean;
  keyboardDisplayRequiresUserAction: boolean;
  hideKeyboardAccessoryView: boolean;
  automaticallyAdjustContentInsets: boolean;
  contentInsetAdjustmentBehavior: "never";
  onMessage(e: { nativeEvent: { data: string } }): void;
  onContentProcessDidTerminate(): void;
}>;

export interface TerminalHandle {
  post(m: ToPage): void;
}

export interface TerminalProps {
  fontSize: number;
  onMessage(m: FromPage): void;
  style?: ViewStyle;
}

export const TerminalView = forwardRef<TerminalHandle, TerminalProps>(function TerminalView({ fontSize, onMessage, style }, ref) {
  const web = useRef<WebHandle>(null);
  // The first size only: later changes go as messages, so the page (and
  // what it shows) isn't rebuilt.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const source = useMemo(() => ({ html: terminalHtml(fontSize) }), []);
  useImperativeHandle(ref, () => ({ post: (m) => web.current?.postMessage(JSON.stringify(m)) }), []);
  return (
    <View style={[styles.box, style]}>
      <Web
        ref={web}
        source={source}
        originWhitelist={["*"]}
        style={styles.web as ViewStyle}
        scrollEnabled={false}
        bounces={false}
        keyboardDisplayRequiresUserAction={false}
        hideKeyboardAccessoryView
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        onMessage={(e) => {
          const m = parseFromPage(e.nativeEvent.data);
          if (m) onMessage(m);
        }}
        onContentProcessDidTerminate={() => web.current?.reload()}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  box: { flex: 1, backgroundColor: C.term },
  web: { flex: 1, backgroundColor: C.term },
});
