import { StyleSheet } from "react-native";
import { C } from "@/theme";

/** A card's hairline: a panel is barely a shade off the page behind it. */
export const EDGE = { borderWidth: StyleSheet.hairlineWidth, borderColor: C.line } as const;
