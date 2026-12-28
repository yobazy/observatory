import { Platform } from "react-native";

/** iOS draws the menu a held row opens (ThreadHold.tsx), and says when it's held. */
export const NATIVE_HOLD = Platform.OS === "ios";
