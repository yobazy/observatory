// A tab's page under iOS's own header: its large title, which shrinks into the
// bar as the page goes up, with its buttons and menus (tools.tsx). The page's
// list goes in first, so iOS knows what scrolls. The web preview has our own
// title over it (TabHeader.tsx).
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { ScreenStack, ScreenStackHeaderCenterView, ScreenStackHeaderSearchBarView, ScreenStackItem, SearchBar } from "react-native-screens";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C } from "@/theme";
import { TabHeader } from "./TabHeader";
import { ToolRow, useNativeTools, type Tool } from "./tools";

/** Room under a tab's list: iOS keeps its bar's own. */
export const FOOT = Platform.OS === "ios" ? 24 : 40;
/** A tab's list goes on under iOS's bars; the second lets a tap on the tab
 *  take it up to where the title is large (toTop.ts). */
export const UNDER_BAR = { contentInsetAdjustmentBehavior: "automatic", scrollToOverflowEnabled: true } as const;
const IOS = Platform.OS === "ios";
/** A pushed page of the same: it goes up under a bar that's only its glass. */
export const UNDER = IOS ? { headerTransparent: true, headerStyle: undefined } : {};

/** iOS's own search field, under the title and away as the page goes up. The
 *  web preview's pages draw theirs (NATIVE_SEARCH). */
export interface PageSearch {
  placeholder: string;
  onChange(text: string): void;
}
export const NATIVE_SEARCH = IOS;

/** `titleView`: drawn in the bar in place of the title, which then stays small. */
export function TabPage({ title, titleView, tools, search, children }: { title: string; titleView?: ReactNode; tools: readonly Tool[]; search?: PageSearch; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const items = useNativeTools(tools, "screen");
  const large = !titleView;
  const typed = useRef(search?.onChange);
  typed.current = search?.onChange;
  const hint = search?.placeholder;
  const field = useMemo(
    () =>
      hint ? (
        <ScreenStackHeaderSearchBarView>
          <SearchBar
            placeholder={hint}
            placement="stacked"
            hideWhenScrolling={false}
            obscureBackground={false}
            hideNavigationBar={false}
            autoCapitalize="none"
            tintColor={C.accent}
            textColor={C.text}
            onChangeText={(e) => typed.current?.(e.nativeEvent.text)}
            onCancelButtonPress={() => typed.current?.("")}
          />
        </ScreenStackHeaderSearchBarView>
      ) : undefined,
    [hint],
  );
  const config = useMemo(
    () => ({
      title: large ? title : "",
      largeTitle: large,
      titleColor: C.text,
      largeTitleColor: C.text,
      color: C.text,
      backgroundColor: large ? "transparent" : C.night,
      translucent: large,
      hideShadow: true,
      largeTitleHideShadow: true,
      headerRightBarButtonItems: items,
      children: titleView ? <ScreenStackHeaderCenterView>{titleView}</ScreenStackHeaderCenterView> : field,
    }),
    [title, large, items, titleView, field],
  );
  if (!IOS)
    return (
      <View style={[styles.fill, { paddingTop: insets.top }]}>
        <View style={styles.head}>{titleView ? <View style={styles.own}>{titleView}<ToolRow tools={tools} /></View> : <TabHeader title={title} right={<ToolRow tools={tools} />} />}</View>
        {children}
      </View>
    );
  return (
    <ScreenStack style={styles.fill}>
      <ScreenStackItem screenId={`tab-${title}`} activityState={2} style={StyleSheet.absoluteFill} contentStyle={styles.page} headerConfig={config}>
        {large ? children : <Under>{children}</Under>}
      </ScreenStackItem>
    </ScreenStack>
  );
}

/** A page that sits below the bar: how far down the screen it starts, for what
 *  makes room for the keyboard (useHeaderOffset). */
function Under({ children }: { children: ReactNode }) {
  const [top, setTop] = useState(0);
  const at = useRef<React.ComponentRef<typeof View>>(null);
  return (
    <View ref={at} style={styles.fill} onLayout={() => at.current?.measureInWindow((_, y) => setTop(y))}>
      <HeaderHeightContext.Provider value={top}>{children}</HeaderHeightContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { flex: 1, backgroundColor: C.night },
  head: { paddingHorizontal: 16 },
  own: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6 },
});
