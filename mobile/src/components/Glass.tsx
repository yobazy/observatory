// iOS 26's glass for a part of ours that floats over a list; a plain panel
// where there is none. expo-router brings it, and draws its own bars with it.
import type { ReactNode } from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { alpha } from "@/lib/colors";
import { EDGE } from "@/lib/edge";
import { C, isLight } from "@/theme";

export const GLASS = Platform.OS === "ios" && isLiquidGlassAvailable();

export function Glass({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  if (!GLASS) return <View style={[EDGE, { backgroundColor: C.panel }, style]}>{children}</View>;
  return (
    // Enough of the panel's own colour that words stay easy to read over a list.
    <GlassView glassEffectStyle="regular" colorScheme={isLight ? "light" : "dark"} tintColor={alpha(C.panel, 0.72)} style={style}>
      {children}
    </GlassView>
  );
}
